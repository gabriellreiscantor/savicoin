// Savini DCA engine tick — runs every minute via pg_cron.
// Phase 1: DRY-RUN ONLY. Uses public Bybit endpoints to simulate.
// v1.1: suporta overrides de preset, hedge_mode (lado_hint) e per-side rows.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BYBIT = "https://api.bybit.com";

type Modo = {
  modo: string;
  base_pct: number;
  max_so: number;
  desvio_pct: number;
  mult_desvio: number;
  mult_volume: number;
  tp_pct: number;
  permitir_short: boolean;
  apenas_short: boolean;
};

type GradeLevel = { idx: number; trigger_pct: number; valor_usd: number; executado: boolean };

function effectiveModo(portfolio: any, modo: Modo): Modo {
  return {
    ...modo,
    base_pct: portfolio.base_pct_override != null ? Number(portfolio.base_pct_override) : modo.base_pct,
    max_so:   portfolio.max_so_override   != null ? Number(portfolio.max_so_override)   : modo.max_so,
    tp_pct:   portfolio.tp_pct_override   != null ? Number(portfolio.tp_pct_override)   : modo.tp_pct,
  };
}

async function getTicker(symbol: string): Promise<number | null> {
  try {
    const r = await fetch(`${BYBIT}/v5/market/tickers?category=linear&symbol=${symbol}`);
    const j = await r.json();
    const price = parseFloat(j?.result?.list?.[0]?.lastPrice);
    return Number.isFinite(price) ? price : null;
  } catch {
    return null;
  }
}

async function getKlines(symbol: string, interval: string, limit: number) {
  const r = await fetch(
    `${BYBIT}/v5/market/kline?category=linear&symbol=${symbol}&interval=${interval}&limit=${limit}`,
  );
  const j = await r.json();
  const list: string[][] = j?.result?.list ?? [];
  return list.map((c) => ({
    open: parseFloat(c[1]),
    high: parseFloat(c[2]),
    low: parseFloat(c[3]),
    close: parseFloat(c[4]),
  })).reverse();
}

function computeRSI(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d; else losses -= d;
  }
  let avgG = gains / period, avgL = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + Math.max(d, 0)) / period;
    avgL = (avgL * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgL === 0) return 100;
  const rs = avgG / avgL;
  return 100 - 100 / (1 + rs);
}

function computeATR(candles: { high: number; low: number; close: number }[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    trs.push(tr);
  }
  const last = trs.slice(-period);
  return last.reduce((a, b) => a + b, 0) / last.length;
}

function buildGrade(capital: number, modo: Modo): GradeLevel[] {
  const grade: GradeLevel[] = [];
  let acc = 0;
  for (let i = 1; i <= modo.max_so; i++) {
    const step = modo.desvio_pct * Math.pow(modo.mult_desvio, i - 1);
    acc += step;
    const valor = capital * (modo.base_pct / 100) * Math.pow(modo.mult_volume, i);
    grade.push({ idx: i, trigger_pct: acc, valor_usd: valor, executado: false });
  }
  return grade;
}

async function processMoeda(
  sb: ReturnType<typeof createClient>,
  portfolio: any,
  moeda: any,
  modo: Modo,
) {
  const symbol: string = moeda.symbol;
  const price = await getTicker(symbol);
  if (price == null) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn", mensagem: `${symbol}: falha ao buscar preço`,
    });
    return;
  }

  // === CICLO ATIVO ===
  if (moeda.ciclo_ativo && moeda.preco_medio) {
    const isShort = moeda.lado === "short";
    const pnlPct = isShort
      ? ((moeda.preco_medio - price) / moeda.preco_medio) * 100
      : ((price - moeda.preco_medio) / moeda.preco_medio) * 100;
    const notional = Number(moeda.preco_medio) * Number(moeda.qtd_total);
    const pnlUsd = (pnlPct / 100) * notional;

    if (pnlPct >= modo.tp_pct) {
      await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo: "tp",
        lado: isShort ? "long" : "short", qtd: moeda.qtd_total, preco: price, pnl_usd: pnlUsd,
        dry_run: true,
      });
      await sb.from("moedas_estado").update({
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0,
        grade: null, ciclos: moeda.ciclos + 1, lucro_moeda: Number(moeda.lucro_moeda) + pnlUsd,
      }).eq("id", moeda.id);
      await sb.from("portfolios").update({
        lucro_acumulado: Number(portfolio.lucro_acumulado) + pnlUsd,
      }).eq("id", portfolio.id);
      return;
    }

    if (pnlPct <= -Number(portfolio.stop_loss_pct)) {
      await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo: "stop",
        lado: isShort ? "long" : "short", qtd: moeda.qtd_total, preco: price, pnl_usd: pnlUsd,
        dry_run: true,
      });
      const novaPerdaDia = Number(portfolio.perda_dia) + Math.abs(pnlUsd);
      const patch: any = { perda_dia: novaPerdaDia };
      if (portfolio.perda_maxima_dia_usd && novaPerdaDia >= Number(portfolio.perda_maxima_dia_usd)) {
        patch.pausado_ate = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `Circuit breaker: perda diária ${novaPerdaDia.toFixed(2)} atingiu limite`,
        });
      }
      patch.lucro_acumulado = Number(portfolio.lucro_acumulado) + pnlUsd;
      await sb.from("portfolios").update(patch).eq("id", portfolio.id);
      await sb.from("moedas_estado").update({
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0,
        grade: null, stops: moeda.stops + 1, lucro_moeda: Number(moeda.lucro_moeda) + pnlUsd,
      }).eq("id", moeda.id);
      return;
    }

    if (moeda.next_order && moeda.grade) {
      const grade: GradeLevel[] = moeda.grade;
      const next = grade.find((g) => !g.executado);
      if (next) {
        const trigger = isShort
          ? Number(moeda.preco_medio) * (1 + next.trigger_pct / 100)
          : Number(moeda.preco_medio) * (1 - next.trigger_pct / 100);
        const cruzou = isShort ? price >= trigger : price <= trigger;
        if (cruzou) {
          const k = await getKlines(symbol, "5", 15);
          if (k.length >= 15) {
            const atr = computeATR(k.slice(0, 14), 14);
            const cur = k[k.length - 1];
            if (atr && (cur.high - cur.low) > 2.5 * atr) {
              await sb.from("eventos_log").insert({
                portfolio_id: portfolio.id, nivel: "warn",
                mensagem: `${symbol}: SO ${next.idx} bloqueada por surge protection`,
              });
              return;
            }
          }
          const qty = next.valor_usd / price;
          const newQty = Number(moeda.qtd_total) + qty;
          const newAvg = (Number(moeda.preco_medio) * Number(moeda.qtd_total) + price * qty) / newQty;
          next.executado = true;
          await sb.from("ordens_log").insert({
            portfolio_id: portfolio.id, symbol, tipo: "safety",
            lado: moeda.lado, qtd: qty, preco: price, dry_run: true,
          });
          await sb.from("moedas_estado").update({
            preco_medio: newAvg, qtd_total: newQty, so_usadas: moeda.so_usadas + 1, grade,
          }).eq("id", moeda.id);
        }
      }
    }
    return;
  }

  // === SEM CICLO — considerar abertura ===
  if (!moeda.first_order || moeda.pausada) return;
  const pausado = portfolio.pausado_ate && new Date(portfolio.pausado_ate) > new Date();
  if (portfolio.parado || pausado) return;

  const ladoHint: string = moeda.lado_hint ?? "auto";
  let lado: "long" | "short";

  if (ladoHint === "long" || ladoHint === "short") {
    // Hedge mode / lado forçado: sem filtro RSI de direção, mas mantém ATR guard
    const k15 = await getKlines(symbol, "15", 30);
    if (k15.length < 20) return;
    const atr = computeATR(k15, 14);
    const lastClose = k15[k15.length - 1].close;
    const atrPct = atr ? (atr / lastClose) * 100 : 0;
    if (atrPct > 1.5) return;
    lado = ladoHint as "long" | "short";
  } else {
    const k15 = await getKlines(symbol, "15", 30);
    if (k15.length < 20) return;
    const closes = k15.map((c) => c.close);
    const rsi = computeRSI(closes, 14);
    const atr = computeATR(k15, 14);
    const lastClose = closes[closes.length - 1];
    const atrPct = atr ? (atr / lastClose) * 100 : 0;
    if (atrPct > 1.5) return;

    if (modo.apenas_short) lado = "short";
    else if (rsi != null && rsi > 70 && modo.permitir_short) lado = "short";
    else if (rsi != null && rsi > 70) return;
    else lado = "long";
  }

  const valorBase = Number(portfolio.capital_usd) * (modo.base_pct / 100);
  const qty = valorBase / price;
  const grade = buildGrade(Number(portfolio.capital_usd), modo);

  await sb.from("ordens_log").insert({
    portfolio_id: portfolio.id, symbol, tipo: "base",
    lado, qtd: qty, preco: price, dry_run: true,
  });
  await sb.from("moedas_estado").update({
    ciclo_ativo: true, lado, preco_medio: price, qtd_total: qty, so_usadas: 0, grade,
  }).eq("id", moeda.id);
}

async function processPortfolio(sb: ReturnType<typeof createClient>, portfolio: any, modosMap: Map<string, Modo>) {
  const hoje = new Date().toISOString().slice(0, 10);
  if (portfolio.dia_atual !== hoje) {
    await sb.from("portfolios").update({ dia_atual: hoje, perda_dia: 0 }).eq("id", portfolio.id);
    portfolio.dia_atual = hoje;
    portfolio.perda_dia = 0;
  }

  const baseModo = modosMap.get(portfolio.modo);
  if (!baseModo) return;
  const modo = effectiveModo(portfolio, baseModo);

  const { data: moedas } = await sb.from("moedas_estado").select("*").eq("portfolio_id", portfolio.id);
  if (!moedas) return;

  for (const m of moedas) {
    try {
      await processMoeda(sb, portfolio, m, modo);
    } catch (err) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "error",
        mensagem: `${m.symbol}[${m.lado_hint}]: ${String(err).slice(0, 300)}`,
      });
      await sb.from("moedas_estado").update({ pausada: true, erro: String(err).slice(0, 300) }).eq("id", m.id);
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: modos } = await sb.from("config_modos").select("*");
  const modosMap = new Map<string, Modo>((modos ?? []).map((m: any) => [m.modo, m]));

  const { data: portfolios } = await sb.from("portfolios").select("*").eq("ativo", true);

  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const p of portfolios ?? []) {
    try {
      await processPortfolio(sb, p, modosMap);
      results.push({ id: p.id, ok: true });
    } catch (err) {
      results.push({ id: p.id, ok: false, error: String(err).slice(0, 300) });
    }
  }

  return new Response(JSON.stringify({ ok: true, processed: results.length, results }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
