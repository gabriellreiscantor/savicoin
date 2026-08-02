// Savini DCA engine tick — CoinTech2u parity build.
// DRY-RUN por padrão. Cada moeda opera em hedge real: uma linha por lado (long/short)
// em moedas_estado, e uma linha compartilhada em moedas_config (per-coin config).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds, nativeAdoptOrphan, nativeCloseSymbol, nativeEquityGuard, nativeOpenCycle, nativeReconcile } from "../_shared/native-exec.ts";
import { montarGrade, type GradeLevel } from "../_shared/grade.ts";
import { feeUsd, getKlines1m, simulateFills, type SimGate } from "../_shared/simfill.ts";
import { bybitFetch, safeJson, type BybitCreds } from "../_shared/bybit-client.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Engine público: sempre mainnet p/ preços/klines de referência.
const ENV_PUB = "mainnet" as const;

// ── Tier 1 · Defesas do bot ───────────────────────────────────────────
// A. Circuit breaker de mercado — pausa abertura de novos ciclos se BTC despencar.
const CIRCUIT_5M_DROP_PCT = 3;   // queda em 5min → circuit abre
const CIRCUIT_15M_DROP_PCT = 5;  // queda em 15min → circuit abre
// D. Idade máxima de posição — alerta se ciclo aberto sem TP há mais que isso.
const POSITION_STALE_HOURS = 72;

type Estrategia = {
  estrategia: string; camadas: number; mult_volume: number; mult_desvio: number;
  desvio_pct: number; tp_pct: number; lados: string;
  desvio_atr_mult?: number | null;
  trailing_dev_atr_mult?: number | null;
  universo_permitido?: string[] | null;
  entrada_rsi?: boolean | null;
  rsi_long_max?: number | null;
  rsi_short_min?: number | null;
  sl_zona_pct?: number | null;
  trailing_tp?: boolean | null;
};

async function getTicker(symbol: string): Promise<number | null> {
  // 2 retries com backoff curto — cobre blip transitório de rede da HL/Bybit.
  // Persistindo, o chamador é quem decide (missingPrice + streak).
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await bybitFetch(ENV_PUB, `/v5/market/tickers?category=linear&symbol=${symbol}`);
      const j = await safeJson(r, `public tickers mainnet ${symbol}`);
      const price = parseFloat(j?.result?.list?.[0]?.lastPrice);
      if (Number.isFinite(price)) return price;
    } catch { /* fall through to retry */ }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
  }
  return null;
}


async function getKlines(symbol: string, interval: string, limit: number) {
  const r = await bybitFetch(ENV_PUB, `/v5/market/kline?category=linear&symbol=${symbol}&interval=${interval}&limit=${limit}`);
  const j = await safeJson(r, `public kline ${symbol} ${interval}`);
  const list: string[][] = j?.result?.list ?? [];
  return list.map((c) => ({
    open: parseFloat(c[1]), high: parseFloat(c[2]),
    low: parseFloat(c[3]), close: parseFloat(c[4]),
  })).reverse();
}

// Tier 1 · A — Circuit breaker de mercado (side-aware).
// Lê 16 candles de 1m do BTC. Se BTC despenca → bloqueia apenas abertura de LONG
// (o short ganha na queda, então continua livre pra abrir). Se BTC dispara pra
// cima → bloqueia apenas abertura de SHORT. Assim a estratégia de hedge não
// perde a perna que estaria lucrando no movimento.
type MarketCircuit = { blockLong: boolean; blockShort: boolean; reason: string | null };
async function computeMarketCircuit(): Promise<MarketCircuit> {
  const none: MarketCircuit = { blockLong: false, blockShort: false, reason: null };
  try {
    const candles = await getKlines("BTCUSDT", "1", 20);
    if (candles.length < 16) return none;
    const last = candles[candles.length - 1].close;
    const t5   = candles[candles.length - 6].close;
    const t15  = candles[candles.length - 16].close;
    if (!Number.isFinite(last) || !Number.isFinite(t5) || !Number.isFinite(t15)) return none;
    const chg5  = ((last - t5)  / t5)  * 100;   // + = pump, − = crash
    const chg15 = ((last - t15) / t15) * 100;
    // Crash → bloqueia LONG
    if (-chg5 >= CIRCUIT_5M_DROP_PCT)  return { blockLong: true, blockShort: false, reason: `BTC caiu ${(-chg5).toFixed(2)}% em 5min → LONG pausado (limite ${CIRCUIT_5M_DROP_PCT}%)` };
    if (-chg15 >= CIRCUIT_15M_DROP_PCT) return { blockLong: true, blockShort: false, reason: `BTC caiu ${(-chg15).toFixed(2)}% em 15min → LONG pausado (limite ${CIRCUIT_15M_DROP_PCT}%)` };
    // Pump → bloqueia SHORT (mesmos limiares, simétricos)
    if (chg5 >= CIRCUIT_5M_DROP_PCT)   return { blockLong: false, blockShort: true, reason: `BTC subiu ${chg5.toFixed(2)}% em 5min → SHORT pausado (limite ${CIRCUIT_5M_DROP_PCT}%)` };
    if (chg15 >= CIRCUIT_15M_DROP_PCT) return { blockLong: false, blockShort: true, reason: `BTC subiu ${chg15.toFixed(2)}% em 15min → SHORT pausado (limite ${CIRCUIT_15M_DROP_PCT}%)` };
    return none;
  } catch {
    return none;
  }
}

function computeATR(candles: { high: number; low: number; close: number }[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const last = trs.slice(-period);
  return last.reduce((a, b) => a + b, 0) / last.length;
}

function computeSMA(candles: { close: number }[], period: number): number | null {
  if (candles.length < period) return null;
  const last = candles.slice(-period);
  return last.reduce((a, b) => a + b.close, 0) / period;
}

function computeRSI(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d; else losses -= d;
  }
  const avgG = gains / period, avgL = losses / period;
  if (avgL === 0) return 100;
  const rs = avgG / avgL;
  return 100 - 100 / (1 + rs);
}

// Snapshot ao vivo — escrita adicional, não afeta decisão do motor.
async function writeSnapshot(
  sb: ReturnType<typeof createClient>,
  portfolio: any,
  moeda: any,
) {
  try {
    const symbol: string = moeda.symbol;
    const [tickerRes, k1h] = await Promise.all([
      bybitFetch(ENV_PUB, `/v5/market/tickers?category=linear&symbol=${symbol}`).then((r) => safeJson(r, `public tickers mainnet ${symbol}`)).catch(() => null),
      getKlines(symbol, "60", 200).catch(() => [] as any[]),
    ]);
    const row = tickerRes?.result?.list?.[0];
    const price = row ? parseFloat(row.lastPrice) : null;
    const funding = row ? parseFloat(row.fundingRate ?? "0") : null;
    const closes = k1h.map((c: any) => c.close);
    const sma168 = computeSMA(k1h, 168);
    const rsi = computeRSI(closes, 14);
    const distPct = sma168 && price ? ((price - sma168) / sma168) * 100 : null;

    // Refresh estado atualizado desta moeda para reflectir a decisão pós-tick.
    const { data: m2 } = await sb.from("moedas_estado").select("*").eq("id", moeda.id).maybeSingle();
    const cur: any = m2 ?? moeda;
    let decisao = "aguardando entrada";
    if (cur.pausada) {
      decisao = `pausada · ${String(cur.erro ?? "sem detalhes").slice(0, 80)}`;
    } else if (cur.ciclo_ativo && cur.preco_medio) {
      const isShort = cur.lado === "short";
      const avg = Number(cur.preco_medio);
      const tp_pct = Number(cur.tp_pct_snapshot ?? 0);
      decisao = `ciclo aberto · ${cur.so_usadas ?? 0} camadas · avg ${avg.toFixed(6)}${tp_pct ? ` · TP ${tp_pct}%` : ""}`;
    } else if (rsi != null) {
      decisao = `aguardando · RSI ${rsi.toFixed(1)}${sma168 && distPct != null ? ` · dist SMA168 ${distPct.toFixed(2)}%` : ""}`;
    }

    await sb.from("tick_snapshot").upsert({
      portfolio_id: portfolio.id, symbol,
      price, rsi, sma168, dist_sma_pct: distPct,
      funding_rate: funding, decisao,
      ciclo_ativo: !!cur.ciclo_ativo, so_usadas: cur.so_usadas ?? 0,
      updated_at: new Date().toISOString(),
    }, { onConflict: "portfolio_id,symbol" });
  } catch { /* snapshot é best-effort */ }
}



// V3 · item 7 — desvio efetivo por volatilidade. Retorna { desvio_efetivo, atr_pct_1h }.
// SAVI-1 v2: se `est.desvio_atr_mult` estiver definido, usa esse multiplicador; senão fallback 0.8×
// (compatibilidade retro — comportamento idêntico ao anterior para todas as demais estratégias).
// Floor: `est.desvio_pct` da estratégia (savi1 v2 tem 1.0% como piso mínimo).
async function volatilityAware(symbol: string, est: Estrategia) {
  const desvio_config = Number(est.desvio_pct) || 0;
  const k1h = await getKlines(symbol, "60", 30);
  if (k1h.length < 15) return { desvio_efetivo: desvio_config, atr_pct_1h: null as number | null };
  const atr = computeATR(k1h, 14);
  const lastClose = k1h[k1h.length - 1].close;
  const atrPct = atr && lastClose > 0 ? (atr / lastClose) * 100 : 0;
  const mult = Number(est.desvio_atr_mult);
  const useMult = Number.isFinite(mult) && mult > 0 ? mult : 0.8;
  const desvio_efetivo = Math.max(desvio_config, useMult * atrPct);
  return { desvio_efetivo, atr_pct_1h: atrPct };
}

async function processLado(
  sb: ReturnType<typeof createClient>,
  portfolio: any,
  moeda: any,
  cfg: any,
  est: Estrategia,
  blockNewCycles: boolean,
  blockLongOnly: boolean,
  blockShortOnly: boolean,
  circuitReason: string | null,
  creds: BybitCreds | null,
) {
  const symbol: string = moeda.symbol;
  const lado: "long" | "short" = moeda.lado_hint === "short" ? "short" : "long";
  const isShort = lado === "short";
  const native = !!creds; // se creds carregou, portfolio.execucao_modo != dry_run

  // Permissão pela posição configurada
  if (cfg.posicao === "long" && isShort) return;
  if (cfg.posicao === "short" && !isShort) return;

  // SAVI-1 v2 · universo_permitido: se a estratégia restringe o universo, bloqueia moedas fora dele.
  // Só bloqueia na ABERTURA (ciclo_ativo=false); posições já abertas seguem até fechar.
  if (!moeda.ciclo_ativo && Array.isArray(est.universo_permitido) && est.universo_permitido.length > 0) {
    if (!est.universo_permitido.includes(symbol)) {
      // Log silencioso (info) — evita poluir o feed a cada tick.
      return;
    }
  }


  const price = await getTicker(symbol);
  if (price == null) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn", mensagem: `${symbol}[${lado}]: falha ao buscar preço`,
    });
    return;
  }

  const dobrar = isShort ? cfg.dobrar_short : cfg.dobrar_long;
  const firstBase = Number(isShort ? cfg.first_order_short_usd : cfg.first_order_long_usd);

  // === CICLO ATIVO ===
  if (moeda.ciclo_ativo && moeda.preco_medio) {
    // Rota pela ORIGEM do ciclo, não pela config atual do portfólio. Um ciclo
    // aberto em simfill (executor pausado, credencial ausente, dry_run) precisa
    // continuar em simfill até fechar, mesmo que a flag native_hl_enabled tenha
    // sido ligada no meio do caminho — caso contrário nativeReconcile vê size=0
    // na HL, acha que a posição fechou e carimba um TP fantasma com pnl=0.
    const origem: "sim" | "native" =
      moeda.ciclo_origem === "native" ? "native"
      : moeda.ciclo_origem === "sim" ? "sim"
      : (native ? "native" : "sim"); // legado (coluna nula) usa a config atual
    if (origem === "native" && native) {
      await nativeReconcile(sb, portfolio, moeda, est, creds!);
      await sb.from("moedas_estado").update({ last_tick_at: new Date().toISOString() }).eq("id", moeda.id);
      return;
    }
    if (origem === "native" && !native) {
      // Ciclo nasceu nativo mas o executor está desligado agora. Não simfilla
      // por cima — só marca last_tick e avisa. O usuário precisa religar a flag.
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "warn",
        mensagem: `${symbol}[${lado}]: ciclo nativo em espera · executor Hyperliquid desligado. Religue native_hl_enabled ou feche manualmente.`,
      });
      await sb.from("moedas_estado").update({ last_tick_at: new Date().toISOString() }).eq("id", moeda.id);
      return;
    }


    // V4 · B1 — Fills a partir do kline entre o último tick e agora, não do preço instantâneo.
    const avg = Number(moeda.preco_medio);
    const qtd = Number(moeda.qtd_total);
    const notional = avg * qtd;
    const alav = Number(cfg.alavancagem);
    const tpTargetPrice = isShort ? avg * (1 - est.tp_pct / 100) : avg * (1 + est.tp_pct / 100);
    // SL absoluto por moeda tem prioridade; fallback SL % do portfólio.
    const slUsd = cfg.sl_usd != null ? Number(cfg.sl_usd) : null;
    const slPctPort = Number(portfolio.stop_loss_pct ?? 0) / 100;
    // Converte slUsd para variação de preço equivalente: slUsd = (dp/avg)*notional*alav ⇒ dp = slUsd*avg/(notional*alav).
    const slPriceGap = slUsd != null && notional > 0 && alav > 0
      ? (slUsd * avg) / (notional * alav)
      : (slPctPort > 0 ? avg * slPctPort : null);
    const slPrice = slPriceGap != null
      ? (isShort ? avg + slPriceGap : avg - slPriceGap)
      : null;

    // Próxima safety pendente
    const gradeArr: GradeLevel[] = (moeda.grade ?? []) as GradeLevel[];
    const nextSafety = moeda.next_order ? gradeArr.find((g) => !g.executado) : undefined;
    const safetyPrice = nextSafety
      ? (isShort ? avg * (1 + nextSafety.trigger_pct / 100) : avg * (1 - nextSafety.trigger_pct / 100))
      : null;

    const since = moeda.last_tick_at ? new Date(moeda.last_tick_at).getTime() : Date.now() - 60_000;
    const candles = await getKlines1m(symbol, since);
    const gates: SimGate[] = [];
    if (slPrice != null) gates.push({ kind: "stop", price: slPrice });
    if (safetyPrice != null && nextSafety) gates.push({ kind: "safety", price: safetyPrice, extra: nextSafety });
    gates.push({ kind: "tp", price: tpTargetPrice });

    const sim = simulateFills(candles, lado, gates);
    // O primeiro disparo é o evento deste tick.
    const first = sim.fired[0];
    const nowIso = new Date().toISOString();

    if (first && first.kind === "tp") {
      // TP maker (limit) → fee maker no notional na entrada + saída.
      const feeIn = feeUsd(notional, "taker"); // base entrou a mercado
      const feeOut = feeUsd(notional, "maker"); // TP como limit
      const pnlGross = ((isShort ? (avg - first.price) : (first.price - avg)) / avg) * notional * alav;
      const pnlNet = pnlGross - feeIn - feeOut;
      await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo: "tp",
        lado, qtd: qtd, preco: first.price, pnl_usd: pnlNet, dry_run: true,
      });
      await sb.from("moedas_estado").update({
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0,
        grade: null, ciclos: moeda.ciclos + 1,
        lucro_moeda: Number(moeda.lucro_moeda) + pnlNet,
        recuperacao_ativa: false, last_tick_at: nowIso,
      }).eq("id", moeda.id);
      await sb.from("portfolios").update({
        lucro_acumulado: Number(portfolio.lucro_acumulado) + pnlNet,
        taxas_acumuladas_usd: Number(portfolio.taxas_acumuladas_usd ?? 0) + feeIn + feeOut,
      }).eq("id", portfolio.id);
      return;
    }

    if (first && first.kind === "stop") {
      // Stop é taker (fechamento a mercado, pior caso).
      const feeIn = feeUsd(notional, "taker");
      const feeOut = feeUsd(notional, "taker");
      const pnlGross = ((isShort ? (avg - first.price) : (first.price - avg)) / avg) * notional * alav;
      const pnlNet = pnlGross - feeIn - feeOut;
      await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo: "stop",
        lado, qtd: qtd, preco: first.price, pnl_usd: pnlNet, dry_run: true,
      });
      // Perda diária só conta perdas reais (pnl negativo). Ganhos não reduzem o balde.
      const novaPerdaDia = Number(portfolio.perda_dia) + (pnlNet < 0 ? Math.abs(pnlNet) : 0);
      const novoLucroAcum = Number(portfolio.lucro_acumulado) + pnlNet;
      const novasTaxas = Number(portfolio.taxas_acumuladas_usd ?? 0) + feeIn + feeOut;
      const patch: any = {
        perda_dia: novaPerdaDia,
        lucro_acumulado: novoLucroAcum,
        taxas_acumuladas_usd: novasTaxas,
      };
      // Mutação local: próximas moedas neste mesmo tick já enxergam perda_dia atualizada
      // e o pausado_ate abaixo — sem isso o balde de perda só é relido no próximo tick,
      // e uma cascata de stops no mesmo tick fura o limite (bug do evento 23:29 UTC).
      portfolio.perda_dia = novaPerdaDia;
      portfolio.lucro_acumulado = novoLucroAcum;
      portfolio.taxas_acumuladas_usd = novasTaxas;
      if (portfolio.perda_maxima_dia_usd && novaPerdaDia >= Number(portfolio.perda_maxima_dia_usd)) {
        const ate = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
        patch.pausado_ate = ate;
        portfolio.pausado_ate = ate;
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `Circuit breaker: perda diária ${novaPerdaDia.toFixed(2)} atingiu limite ${Number(portfolio.perda_maxima_dia_usd).toFixed(2)} — portfólio pausado por 24h`,
        });
      }
      await sb.from("portfolios").update(patch).eq("id", portfolio.id);
      await sb.from("moedas_estado").update({
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0,
        grade: null, stops: moeda.stops + 1,
        lucro_moeda: Number(moeda.lucro_moeda) + pnlNet,
        recuperacao_ativa: dobrar, last_tick_at: nowIso,
      }).eq("id", moeda.id);
      return;
    }

    if (first && first.kind === "safety" && nextSafety) {
      // Safety é limit (maker) — desconta fee maker na entrada dessa camada.
      // Surge protection ainda vale.
      const k5 = await getKlines(symbol, "5", 15);
      if (k5.length >= 15) {
        const atr5 = computeATR(k5.slice(0, 14), 14);
        const cur = k5[k5.length - 1];
        if (atr5 && (cur.high - cur.low) > 2.5 * atr5) {
          await sb.from("eventos_log").insert({
            portfolio_id: portfolio.id, nivel: "warn",
            mensagem: `${symbol}[${lado}]: SO ${nextSafety.idx} bloqueada por surge protection`,
          });
          await sb.from("moedas_estado").update({ last_tick_at: nowIso }).eq("id", moeda.id);
          return;
        }
      }
      const fillPrice = first.price;
      const qtyNew = nextSafety.valor_usd / fillPrice;
      const newQty = qtd + qtyNew;
      const newAvg = (avg * qtd + fillPrice * qtyNew) / newQty;
      const feeMaker = feeUsd(nextSafety.valor_usd, "maker");
      nextSafety.executado = true;
      await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo: "safety",
        lado, qtd: qtyNew, preco: fillPrice, dry_run: true,
      });
      await sb.from("moedas_estado").update({
        preco_medio: newAvg, qtd_total: newQty,
        so_usadas: moeda.so_usadas + 1, grade: gradeArr,
        last_tick_at: nowIso,
      }).eq("id", moeda.id);
      await sb.from("portfolios").update({
        taxas_acumuladas_usd: Number(portfolio.taxas_acumuladas_usd ?? 0) + feeMaker,
      }).eq("id", portfolio.id);
      return;
    }

    await sb.from("moedas_estado").update({ last_tick_at: nowIso }).eq("id", moeda.id);
    return;
  }


  // === ABERTURA DE CICLO ===
  if (!moeda.first_order || moeda.pausada) return;
  const pausado = portfolio.pausado_ate && new Date(portfolio.pausado_ate) > new Date();
  if (portfolio.parado || pausado) return;

  // ONE-WAY NETTING: em portfólios sem hedge (ex: Hyperliquid), a mesma moeda
  // não pode ter LONG e SHORT abertos simultaneamente. Se o lado oposto já está
  // ativo, aborta a abertura deste tick — a estratégia decide qual lado abrir
  // via SMA168 quando o ciclo oposto fechar.
  if (!portfolio.hedge_mode) {
    const oppHint = isShort ? "long" : "short";
    const { data: opp } = await sb
      .from("moedas_estado")
      .select("ciclo_ativo")
      .eq("portfolio_id", portfolio.id)
      .eq("symbol", symbol)
      .eq("lado_hint", oppHint)
      .maybeSingle();
    if (opp?.ciclo_ativo) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[${lado}]: abertura bloqueada · one-way (lado ${oppHint} já aberto)`,
      });
      return;
    }
  }


  // V4 · Piso de TP (item 9a): base taker 0.055% + TP maker 0.02% = 0.075%; piso = 2× = 0.15%.
  // Se a estratégia definir TP abaixo disso, pausa a moeda com erro específico — evita
  // loop de logs e força o usuário a corrigir o TP antes que ordens custem mais que rendem.
  const TP_FLOOR_PCT = 0.15;
  if (Number(est.tp_pct) < TP_FLOOR_PCT) {
    await sb.from("moedas_estado").update({
      pausada: true,
      erro: `TP_BELOW_FLOOR: tp ${est.tp_pct}% < piso ${TP_FLOOR_PCT}% (2× custos maker+taker)`,
    }).eq("id", moeda.id);
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: `${symbol}[${lado}]: pausada · TP ${est.tp_pct}% abaixo do piso ${TP_FLOOR_PCT}% (custos ida+volta ~0.075%)`,
    });
    return;
  }


  // V3 · Fase 2A — kill switch do portfólio (freio de emergência do usuário).
  if (portfolio.kill_switch) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: `${symbol}[${lado}]: abertura bloqueada · kill switch ativo`,
    });
    return;
  }

  // V3 · item 6 — freio de correlação global do portfólio.
  if (blockNewCycles) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: `${symbol}[${lado}]: abertura bloqueada · freio de correlação (mercado caindo em bloco)`,
    });
    return;
  }
  // Tier 1 · A (v2) — Circuit breaker side-aware: bloqueia só o lado desfavorecido.
  if ((blockLongOnly && !isShort) || (blockShortOnly && isShort)) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: `${symbol}[${lado}]: abertura bloqueada · ${circuitReason ?? "circuit breaker por lado"}`,
    });
    return;
  }

  // V3 · Fase 2B — funding aware. Bloqueia abertura se |funding| desfavorável
  // > 0.05% e faltarem menos de 30min para o próximo pagamento (custo iminente).
  if (portfolio.funding_aware !== false) {
    try {
      const r = await bybitFetch(ENV_PUB, `/v5/market/tickers?category=linear&symbol=${symbol}`);
      const j = await safeJson(r, `public tickers funding ${symbol}`);
      const row = j?.result?.list?.[0];
      const fundingRate = parseFloat(row?.fundingRate ?? "0");
      const nextMs = parseInt(row?.nextFundingTime ?? "0");
      const minsToFunding = nextMs ? (nextMs - Date.now()) / 60000 : 999;
      const iminente = minsToFunding > 0 && minsToFunding < 30;
      // Long paga quando funding > 0. Short paga quando funding < 0.
      const desfavoravel = !isShort
        ? fundingRate > 0.0005
        : fundingRate < -0.0005;
      if (iminente && desfavoravel) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "info",
          mensagem: `${symbol}[${lado}]: abertura adiada · funding ${(fundingRate * 100).toFixed(4)}% em ${minsToFunding.toFixed(0)}min`,
        });
        return;
      }
    } catch { /* falha na consulta pública não deve travar o motor */ }
  }

  // Guard de volatilidade (ATR)
  const k15 = await getKlines(symbol, "15", 30);
  if (k15.length < 20) return;
  const atr = computeATR(k15, 14);
  const lastClose = k15[k15.length - 1].close;
  const atrPct = atr ? (atr / lastClose) * 100 : 0;
  if (atrPct > 1.5) return;

  // V3 · item 4 — filtro de tendência (SMA 168h ≈ 7 dias).
  // FAIL-CLOSED: quando o filtro está ligado e não dá pra computar a SMA168
  // (klines parciais / proxy hiccup / rate limit), não abre. Antes o `null`
  // de computeSMA silenciava o gate e deixava passar aberturas fantasma.
  if (portfolio.filtro_tendencia_ativo !== false) {
    const k1h = await getKlines(symbol, "60", 200);
    const sma168 = computeSMA(k1h, 168);
    if (sma168 == null) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[${lado}]: abertura adiada · SMA168 indisponível (klines=${k1h.length}/168)`,
      });
      return;
    }
    if (!isShort && price <= sma168) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[long]: abertura evitada · preço abaixo da SMA168 (tendência de baixa)`,
      });
      return;
    }
    if (isShort && price >= sma168) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[short]: abertura evitada · preço acima da SMA168 (tendência de alta)`,
      });
      return;
    }
  }

  // SAVI-1 v2 · entrada por RSI (só bloqueia ABERTURA de ciclo; safeties intactas).
  if (est.entrada_rsi) {
    const k1hRsi = await getKlines(symbol, "60", 30);
    const rsi = computeRSI(k1hRsi.map((c) => c.close), 14);
    if (rsi == null) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[${lado}]: abertura adiada · RSI indisponível`,
      });
      return;
    }
    const rsiMax = Number(est.rsi_long_max);
    const rsiMin = Number(est.rsi_short_min);
    if (!isShort && Number.isFinite(rsiMax) && rsi > rsiMax) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[long]: abertura evitada · RSI ${rsi.toFixed(1)} > ${rsiMax} (não sobrevendido)`,
      });
      return;
    }
    if (isShort && Number.isFinite(rsiMin) && rsi < rsiMin) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `${symbol}[short]: abertura evitada · RSI ${rsi.toFixed(1)} < ${rsiMin} (não sobrecomprado)`,
      });
      return;
    }
  }

  // V3 · item 7 — espaçamento adaptativo por ATR 1h.
  const vol = await volatilityAware(symbol, est);
  // Fonte da verdade da grade: first_order_* da moeda + estratégia + max_so_override do portfólio.
  // Não usa base_pct/mult_volume do modo; o wizard converte o modo em first_order/max_so ao criar.
  const gradePlan = montarGrade({
    firstOrderUsd: firstBase,
    estrategia: est,
    maxSoOverride: portfolio.max_so_override,
    desvioEfetivo: vol.desvio_efetivo,
    dobrarPrimeira: !!moeda.recuperacao_ativa,
  });
  const first = gradePlan.firstUsd;
  const qty = first / price;
  const grade = gradePlan.levels;

  // MODO NATIVO: abre na Bybit (Market base + trading-stop + camadas PostOnly).
  if (native) {
    await nativeOpenCycle(sb, portfolio, moeda, cfg, est, lado, first, price, grade as any, creds!);
    await sb.from("moedas_estado").update({ last_tick_at: new Date().toISOString() }).eq("id", moeda.id);
    return;
  }

  await sb.from("ordens_log").insert({
    portfolio_id: portfolio.id, symbol, tipo: "base",
    lado, qtd: qty, preco: price, dry_run: true,
  });
  const feeBase = feeUsd(first, "taker");
  await sb.from("portfolios").update({
    taxas_acumuladas_usd: Number(portfolio.taxas_acumuladas_usd ?? 0) + feeBase,
  }).eq("id", portfolio.id);
  await sb.from("moedas_estado").update({
    ciclo_ativo: true, lado, preco_medio: price, qtd_total: qty, so_usadas: 0, grade,
    last_tick_at: new Date().toISOString(),
    ciclo_iniciado_em: new Date().toISOString(), stale_alerted: false, // Tier 1 · D
    ciclo_origem: "sim",
  }).eq("id", moeda.id);

}

async function processPortfolio(
  sb: ReturnType<typeof createClient>,
  portfolio: any,
  estMap: Map<string, Estrategia>,
  marketCircuit: { open: boolean; reason: string | null },
) {
  // V4 · A4 — Advisory lock por portfolio (leased row com TTL 2min).
  const lockRes = await (sb as any).rpc("try_lock_portfolio", { p_id: portfolio.id });
  if (lockRes?.data !== true) {
    return; // outro tick já está processando este portfolio.
  }

  try {
    const hoje = new Date().toISOString().slice(0, 10);
    if (portfolio.dia_atual !== hoje) {
      await sb.from("portfolios").update({ dia_atual: hoje, perda_dia: 0 }).eq("id", portfolio.id);
      portfolio.dia_atual = hoje; portfolio.perda_dia = 0;
    }

    const [{ data: moedas }, { data: cfgs }] = await Promise.all([
      sb.from("moedas_estado").select("*").eq("portfolio_id", portfolio.id),
      sb.from("moedas_config").select("*").eq("portfolio_id", portfolio.id),
    ]);
    if (!moedas) return;
    // Health-check: portfólio ativo sem moedas_estado é um "zumbi" (INSERT parcial via banco).
    // Loga uma vez por tick — engine não abre ciclo porque não há linha p/ iterar.
    if (moedas.length === 0 && (cfgs?.length ?? 0) > 0) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "warn",
        mensagem: `Portfólio zumbi: ${cfgs!.length} moedas em config sem moedas_estado. Rode criar_portfolio_completo() ou recrie pelo wizard.`,
      });
    }
    const cfgBySym = new Map<string, any>((cfgs ?? []).map((c: any) => [c.symbol, c]));


    const totalCoins = moedas.length;
    const stressed = moedas.filter((m: any) => (m.so_usadas ?? 0) >= 3).length;
    const stressedPct = totalCoins > 0 ? stressed / totalCoins : 0;
    const correlationBlock = totalCoins >= 2 && stressedPct >= 0.6;
    // Tier 1 · A (v2) — Circuit breaker é side-aware; correlationBlock ainda pausa ambos.
    const circuitAny = marketCircuit.blockLong || marketCircuit.blockShort;
    const blockNewCycles = correlationBlock;
    if (correlationBlock) {
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "warn",
        mensagem: `Freio de correlação ativo: ${stressed}/${totalCoins} moedas em stress (≥3 camadas). Abertura pausada.`,
      });
    }
    if (circuitAny) {
      const prev = portfolio.market_circuit_paused_at ? new Date(portfolio.market_circuit_paused_at).getTime() : 0;
      if (Date.now() - prev > 60_000) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[CIRCUIT BREAKER] ${marketCircuit.reason}. Lado oposto continua livre pra abrir (hedge preservado).`,
        });
      }
      await sb.from("portfolios").update({ market_circuit_paused_at: new Date().toISOString() }).eq("id", portfolio.id);
      portfolio.market_circuit_paused_at = new Date().toISOString();
    }

    // Credenciais nativas — carregadas 1x por tick.
    const creds = await loadCreds(sb, portfolio);

    // Helper: computa equity LOCAL do portfólio (capital + realizado + flutuante).
    // Usado pelo equity guard (native e dry-run) e pelos guards de trailing/profit.
    const capital = Number(portfolio.capital_usd);
    const computeLocalEquity = async () => {
      const realized = Number(portfolio.lucro_acumulado ?? 0);
      let unrealized = 0;
      let missingPrice = false;
      const openLegs: { m: any; cfg: any; price: number; pnl: number }[] = [];
      for (const m of moedas) {
        if (!m.ciclo_ativo || !m.preco_medio || !m.qtd_total) continue;
        const cfg = cfgBySym.get(m.symbol);
        if (!cfg) continue;
        const price = await getTicker(m.symbol);
        if (price == null) { missingPrice = true; continue; }
        const avg = Number(m.preco_medio);
        const qty = Number(m.qtd_total);
        const alav = Number(cfg.alavancagem ?? 1);
        const isShort = m.lado === "short";
        const pnl = ((isShort ? (avg - price) : (price - avg)) / avg) * (avg * qty) * alav;
        unrealized += pnl;
        openLegs.push({ m, cfg, price, pnl });
      }
      return { realized, unrealized, openLegs, missingPrice, equityLocal: capital + realized + unrealized };
    };

    // V4 · A2 — Equity Guard native no início do tick, usando EQUITY LOCAL.
    // Fail-closed HÍBRIDO (Opção C):
    //   ticks 1-4 sem preço → warn + bloqueia aberturas (guards não avaliados);
    //   tick 5 sem preço COM posição aberta → FLATTEN GERAL reduce-only + kill_switch;
    //   tick 5 sem preço SEM posição aberta → parado=true (sem flatten);
    //   feed voltando em qualquer momento antes do 5 → zera streak.
    // Reduce-only não depende do nosso feed público, então funciona mesmo cego.
    let feedFailBlockOpenings = false;
    if (creds) {
      const pre = await computeLocalEquity();
      const prevStreak = Number(portfolio.missing_price_streak ?? 0);
      if (pre.missingPrice) {
        const newStreak = prevStreak + 1;
        // Feed morreu → zera o streak de "feed OK".
        await sb.from("portfolios").update({
          missing_price_streak: newStreak,
          feed_ok_streak: 0,
        }).eq("id", portfolio.id);
        portfolio.missing_price_streak = newStreak;
        portfolio.feed_ok_streak = 0;
        if (newStreak >= 5) {
          const ativasDb = moedas.filter((m: any) => m.ciclo_ativo);
          if (ativasDb.length > 0) {
            // Trava anti-loop: se JÁ religou automaticamente nas últimas 24h,
            // este é o segundo apagão do dia → marca 'feed_morto_recorrente'
            // e NÃO religa mais sozinho.
            const lastAuto = portfolio.last_auto_resume_at ? new Date(portfolio.last_auto_resume_at).getTime() : 0;
            const recorrente = lastAuto > 0 && (Date.now() - lastAuto) < 24 * 3600_000;
            const motivo = recorrente ? "feed_morto_recorrente" : "feed_morto";
            let totalPnl = 0;
            const nowIso = new Date().toISOString();
            for (const m of ativasDb) {
              // nativeCloseSymbol já grava ordens_log (tipo=flatten_feed_morto)
              // e atualiza lucro_acumulado + perda_dia com pnl real via getLastClosedPnl.
              totalPnl += await nativeCloseSymbol(sb, portfolio, m, creds, { tipo: "flatten_feed_morto" });
            }
            await sb.from("moedas_estado").update({
              ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
              so_usadas: 0, grade: null, stale_alerted: false, last_tick_at: nowIso,
            }).eq("portfolio_id", portfolio.id);
            await sb.from("portfolios").update({
              parado: true, kill_switch: true, kill_switch_motivo: motivo,
              missing_price_streak: newStreak, feed_ok_streak: 0,
            }).eq("id", portfolio.id);
            await sb.from("eventos_log").insert({
              portfolio_id: portfolio.id, nivel: "error",
              mensagem: recorrente
                ? `[FEED MORTO · RECORRENTE] segundo apagão em <24h. FLATTEN GERAL executado (pnl ${totalPnl.toFixed(2)} USDT). kill_switch travado com motivo 'feed_morto_recorrente' — NÃO religa sozinho, aguarda intervenção manual.`
                : `[FEED MORTO] feed público sem preço por ${newStreak} ticks e havia ${ativasDb.length} ${ativasDb.length === 1 ? "perna aberta" : "pernas abertas"}. FLATTEN GERAL executado (reduce-only, cego), pnl ${totalPnl.toFixed(2)} USDT contabilizado como flatten_feed_morto. kill_switch ATIVADO (motivo 'feed_morto', religa auto após 10 ticks estáveis).`,
            });
          } else {
            if (!portfolio.parado) {
              await sb.from("portfolios").update({ parado: true }).eq("id", portfolio.id);
              await sb.from("eventos_log").insert({
                portfolio_id: portfolio.id, nivel: "error",
                mensagem: `[FEED MORTO] feed público sem preço por ${newStreak} ticks (nenhuma posição aberta). Portfólio PARADO; libere manualmente quando o feed voltar.`,
              });
            }
          }
          return;
        }
        // 1-4 ticks: só bloqueia aberturas e loga warn (não fecha, não para).
        feedFailBlockOpenings = true;
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[FEED] preço público ausente para alguma perna aberta (tick ${newStreak}/5). Aberturas bloqueadas; guards não avaliados. Se persistir até 5, flatten geral automático.`,
        });
      } else {
        if (prevStreak > 0) {
          await sb.from("portfolios").update({ missing_price_streak: 0 }).eq("id", portfolio.id);
          portfolio.missing_price_streak = 0;
        }
        // Feed OK → conta streak de estabilidade e tenta religamento automático
        // se o kill_switch atual for de 'feed_morto'.
        const prevOk = Number(portfolio.feed_ok_streak ?? 0);
        const newOk = prevOk + 1;
        await sb.from("portfolios").update({ feed_ok_streak: newOk }).eq("id", portfolio.id);
        portfolio.feed_ok_streak = newOk;
        if (
          portfolio.kill_switch &&
          portfolio.kill_switch_motivo === "feed_morto" &&
          newOk >= 10
        ) {
          const ativasDb = moedas.filter((m: any) => m.ciclo_ativo);
          if (ativasDb.length === 0) {
            const nowIso = new Date().toISOString();
            await sb.from("portfolios").update({
              kill_switch: false, parado: false, kill_switch_motivo: null,
              feed_ok_streak: 0, missing_price_streak: 0,
              last_auto_resume_at: nowIso,
            }).eq("id", portfolio.id);
            portfolio.kill_switch = false;
            portfolio.parado = false;
            portfolio.kill_switch_motivo = null;
            portfolio.feed_ok_streak = 0;
            portfolio.last_auto_resume_at = nowIso;
            await sb.from("eventos_log").insert({
              portfolio_id: portfolio.id, nivel: "info",
              mensagem: `[FEED OK] feed público estável por 10 ticks consecutivos. Religamento automático: kill_switch desativado (motivo era 'feed_morto'). Volta a operar do zero — sem posição, grade nova no próximo sinal válido. Trava anti-loop: só religa 1x por 24h.`,
            });
          }
        }
        const tripped = await nativeEquityGuard(sb, portfolio, moedas, creds, pre.equityLocal, {
          openLegsCount: pre.openLegs.length, missingPrice: false,
        });
        if (tripped) return;
      }
    }





    // V4 · A3 — Adoção de órfãs ANTES de processar cada moeda em native.
    if (creds) {
      for (const m of moedas) {
        const cfg = cfgBySym.get(m.symbol);
        const est = cfg ? estMap.get(cfg.estrategia) : null;
        if (!cfg || !est) continue;
        await nativeAdoptOrphan(sb, portfolio, m, cfg, est, creds);
      }
      // Recarrega moedas (adopt pode ter alterado ciclo_ativo).
      const { data: refreshed } = await sb.from("moedas_estado").select("*").eq("portfolio_id", portfolio.id);
      if (refreshed) moedas.splice(0, moedas.length, ...refreshed);
    }

    // ────────────────────────────────────────────────────────────────
    // V5 · Guards ligados no engine (equity guard dry-run + trailing + profit).
    // Recomputa após adopt para pegar novas órfãs adotadas.
    // ────────────────────────────────────────────────────────────────
    const post = await computeLocalEquity();
    const realized = post.realized;
    const openLegs = post.openLegs;
    const equityDry = post.equityLocal;
    const equityConfiavel = !post.missingPrice && !feedFailBlockOpenings;


    // Tier 1 · E — Monitor de desequilíbrio de hedge.
    // Só faz sentido em portfólios hedge (long+short simultâneos). Em one-way
    // (Hyperliquid, ex-hedge_mode=false) só existe uma perna por vez → o alerta
    // vira ruído estrutural. Suprimimos por completo.
    if (portfolio.hedge_mode) {
      let notionalLong = 0, notionalShort = 0;
      for (const leg of openLegs) {
        const notional = Number(leg.m.preco_medio) * Number(leg.m.qtd_total) * Number(leg.cfg.alavancagem ?? 1);
        if (leg.m.lado === "short") notionalShort += notional; else notionalLong += notional;
      }
      const imbalance = Math.abs(notionalLong - notionalShort);
      const imbPct = capital > 0 ? (imbalance / capital) * 100 : 0;
      const THRESH = Number(portfolio.hedge_imbalance_pct ?? 40);
      const nowMs = Date.now();
      const lastMs = portfolio.hedge_imbalance_alerted_at ? new Date(portfolio.hedge_imbalance_alerted_at).getTime() : 0;
      if (THRESH > 0 && imbPct >= THRESH && (nowMs - lastMs) > 30 * 60_000) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[HEDGE DESEQUILIBRADO] exposição líquida ${imbPct.toFixed(1)}% do capital (long $${notionalLong.toFixed(0)} vs short $${notionalShort.toFixed(0)}, limite ${THRESH}%). Revise antes de novo choque de mercado.`,
        });
        await sb.from("portfolios").update({ hedge_imbalance_alerted_at: new Date().toISOString() }).eq("id", portfolio.id);
        portfolio.hedge_imbalance_alerted_at = new Date().toISOString();
      }
    }


    // EQUITY GUARD dry-run (native já tratado acima).
    if (!creds && equityConfiavel) {
      const cut = Number(portfolio.equity_guard_cut_loss_usd ?? 0);
      if (cut > 0 && !portfolio.kill_switch && equityDry <= cut) {
        let totalPnl = 0;
        const nowIso = new Date().toISOString();
        for (const leg of openLegs) {
          const avg = Number(leg.m.preco_medio);
          const qty = Number(leg.m.qtd_total);
          const notional = avg * qty;
          const pnlNet = leg.pnl - feeUsd(notional, "taker") * 2;
          totalPnl += pnlNet;
          await sb.from("ordens_log").insert({
            portfolio_id: portfolio.id, symbol: leg.m.symbol, tipo: "stop",
            lado: leg.m.lado, qtd: qty, preco: leg.price, pnl_usd: pnlNet, dry_run: true,
          });
          await sb.from("moedas_estado").update({
            ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
            so_usadas: 0, grade: null, stops: (leg.m.stops ?? 0) + 1,
            lucro_moeda: Number(leg.m.lucro_moeda ?? 0) + pnlNet, last_tick_at: nowIso,
          }).eq("id", leg.m.id);
        }
        await sb.from("portfolios").update({
          kill_switch: true,
          kill_switch_motivo: "equity_guard",
          lucro_acumulado: realized + totalPnl,
        }).eq("id", portfolio.id);
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "error",
          mensagem: `[EQUITY GUARD] equity ${equityDry.toFixed(2)} <= cut ${cut.toFixed(2)}. Fechado tudo (${openLegs.length} ${openLegs.length === 1 ? "posição" : "posições"}, pnl ${totalPnl.toFixed(2)}), kill_switch ATIVADO.`,
        });
        return;
      }
    }

    // Tier 1 · B — TRAILING equity guard (universal: dry_run + native).
    // Atualiza o pico com equity LOCAL mark-to-market (capital + realizado +
    // flutuante). Se equity cair mais que trailing_dd_pct do pico → fecha tudo
    // e ativa kill_switch. Só dispara se pico > capital (evita trip no boot).
    // FAIL-CLOSED: só roda se o feed veio; sem preço confiável, pula.
    if (equityConfiavel) {
      const trailPct = Number(portfolio.trailing_dd_pct ?? 15);
      const prevPeak = Number(portfolio.equity_peak_usd ?? capital);
      const peak = Math.max(prevPeak, equityDry, capital);
      if (peak > prevPeak) {
        await sb.from("portfolios").update({ equity_peak_usd: peak }).eq("id", portfolio.id);
        portfolio.equity_peak_usd = peak;
      }
      const drawdown = peak > 0 ? ((peak - equityDry) / peak) * 100 : 0;
      if (peak > capital && trailPct > 0 && !portfolio.kill_switch && drawdown >= trailPct) {
        let totalPnl = 0;
        const nowIso = new Date().toISOString();
        if (creds) {
          // NATIVE: fecha via nativeCloseSymbol (mercado reduce-only na HL).
          // nativeCloseSymbol já grava ordens_log (tipo=flatten_guard) e atualiza
          // lucro_acumulado + perda_dia com pnl real via getLastClosedPnl.
          const ativas = moedas.filter((m: any) => m.ciclo_ativo);
          for (const m of ativas) {
            totalPnl += await nativeCloseSymbol(sb, portfolio, m, creds, { tipo: "flatten_guard" });
          }
          await sb.from("moedas_estado").update({
            ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
            so_usadas: 0, grade: null, stale_alerted: false, last_tick_at: nowIso,
          }).eq("portfolio_id", portfolio.id);
          await sb.from("portfolios").update({
            kill_switch: true,
            kill_switch_motivo: "trailing_dd",
          }).eq("id", portfolio.id);
        } else {
          // DRY-RUN: fecha simulado a preço público.
          for (const leg of openLegs) {
            const avg = Number(leg.m.preco_medio);
            const qty = Number(leg.m.qtd_total);
            const notional = avg * qty;
            const pnlNet = leg.pnl - feeUsd(notional, "taker") * 2;
            totalPnl += pnlNet;
            await sb.from("ordens_log").insert({
              portfolio_id: portfolio.id, symbol: leg.m.symbol, tipo: "stop",
              lado: leg.m.lado, qtd: qty, preco: leg.price, pnl_usd: pnlNet, dry_run: true,
            });
            await sb.from("moedas_estado").update({
              ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
              so_usadas: 0, grade: null, stops: (leg.m.stops ?? 0) + 1,
              lucro_moeda: Number(leg.m.lucro_moeda ?? 0) + pnlNet, last_tick_at: nowIso,
              stale_alerted: false,
            }).eq("id", leg.m.id);
          }
          await sb.from("portfolios").update({
            kill_switch: true,
            kill_switch_motivo: "trailing_dd",
            lucro_acumulado: realized + totalPnl,
          }).eq("id", portfolio.id);
        }
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "error",
          mensagem: `[TRAILING GUARD${creds ? " · native" : ""}] drawdown ${drawdown.toFixed(2)}% do pico $${peak.toFixed(2)} (limite ${trailPct}%). Fechado tudo (${openLegs.length} ${openLegs.length === 1 ? "posição" : "posições"}, pnl ${totalPnl.toFixed(2)}), kill_switch ATIVADO.`,
        });
        return;
      }
    }


    // PROFIT GUARD — TRAVA DE LUCRO.
    // Ao bater a meta: o lucro JÁ REALIZADO vira capital (novo piso), o robô
    // para de ABRIR novos ciclos por 24h (posições abertas seguem até TP/stop)
    // e todos os guards são recalculados na mesma proporção sobre o novo capital.
    // Fail-closed: só avalia com equity confiável.
    const meta = Number(portfolio.profit_guard_transfer_at_usd ?? 0);
    if (equityConfiavel && meta > 0 && !portfolio.profit_guard_hit_at && equityDry >= meta) {
      const realizadoTravado = Math.max(0, Number(portfolio.lucro_acumulado ?? 0));
      const novoCapital = capital + realizadoTravado;
      const ratio = capital > 0 ? novoCapital / capital : 1;
      const ate = new Date(Date.now() + 24 * 3_600_000).toISOString();
      const patchPG: Record<string, unknown> = {
        profit_guard_hit_at: new Date().toISOString(),
        lucro_protegido_usd: Number(portfolio.lucro_protegido_usd ?? 0) + realizadoTravado,
        capital_usd: novoCapital,
        lucro_acumulado: 0,
        pausado_ate: ate,
        equity_peak_usd: equityDry,
        profit_guard_transfer_at_usd: meta * ratio,
      };
      if (portfolio.equity_guard_cut_loss_usd != null)
        patchPG.equity_guard_cut_loss_usd = Number(portfolio.equity_guard_cut_loss_usd) * ratio;
      if (portfolio.perda_maxima_dia_usd != null)
        patchPG.perda_maxima_dia_usd = Number(portfolio.perda_maxima_dia_usd) * ratio;

      await sb.from("portfolios").update(patchPG).eq("id", portfolio.id);
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "info",
        mensagem: `[PROFIT GUARD] equity ${equityDry.toFixed(2)} >= meta ${meta.toFixed(2)}. Lucro de ${realizadoTravado.toFixed(2)} USDT TRAVADO como capital (novo capital ${novoCapital.toFixed(2)}). Novas aberturas pausadas por 24h; posições abertas seguem até TP/stop. Próxima meta: ${(meta * ratio).toFixed(2)}.`,
      });
      Object.assign(portfolio, patchPG);
    }



    // Tier 1 · D — Alerta de posição parada há muito tempo (sem TP).
    // Loga UMA vez por ciclo (via stale_alerted) — não fecha nada automaticamente.
    for (const leg of openLegs) {
      if (leg.m.stale_alerted) continue;
      const startedRaw = leg.m.ciclo_iniciado_em;
      if (!startedRaw) continue;
      const ageMs = Date.now() - new Date(startedRaw).getTime();
      const ageH = ageMs / 3_600_000;
      if (ageH >= POSITION_STALE_HOURS) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[POSIÇÃO PARADA] ${leg.m.symbol}[${leg.m.lado}] aberta há ${ageH.toFixed(1)}h sem bater TP (pnl ${leg.pnl.toFixed(2)}). Revise no dashboard.`,
        });
        await sb.from("moedas_estado").update({ stale_alerted: true }).eq("id", leg.m.id);
      }
    }



    const AUTO_RETRY_MIN = 10;
    for (const m of moedas) {
      try {
        // Auto-restart: se estava pausada há >10min por erro transiente, destrava e tenta de novo.
        if (m.pausada && m.erro && !String(m.erro).startsWith("TP_BELOW_FLOOR")) {
          const desde = m.pausada_desde ? new Date(m.pausada_desde).getTime() : 0;
          if (Date.now() - desde >= AUTO_RETRY_MIN * 60_000) {
            await sb.from("moedas_estado").update({ pausada: false, erro: null, pausada_desde: null }).eq("id", m.id);
            await sb.from("eventos_log").insert({
              portfolio_id: portfolio.id, nivel: "info",
              mensagem: `${m.symbol}[${m.lado_hint}]: auto-restart após ${AUTO_RETRY_MIN}min pausada · tentando operar novamente`,
            });
            m.pausada = false; m.erro = null;
          }
        }
        const cfg = cfgBySym.get(m.symbol);
        if (!cfg) continue;
        const est = estMap.get(cfg.estrategia);
        if (!est) continue;
        await processLado(sb, portfolio, m, cfg, est, blockNewCycles || feedFailBlockOpenings, marketCircuit.blockLong, marketCircuit.blockShort, marketCircuit.reason, creds);
      } catch (err) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "error",
          mensagem: `${m.symbol}[${m.lado_hint}]: ${String(err).slice(0, 300)}`,
        });
        await sb.from("moedas_estado").update({ pausada: true, erro: String(err).slice(0, 300), pausada_desde: new Date().toISOString() }).eq("id", m.id);
      }

      // Escrita ADICIONAL — snapshot ao vivo. Nunca altera decisão.
      await writeSnapshot(sb, portfolio, m);
    }
  } finally {
    await (sb as any).rpc("release_lock_portfolio", { p_id: portfolio.id });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  // Vacina 2 — SMOKE DE BOOT: health-check auth-free, sem side-effects.
  // Se o módulo tem boot error (syntax, duplicate decl, import quebrado), Deno.serve
  // nunca chega a rodar → curl abaixo retorna 5xx/timeout e o deploy é reprovado.
  // Chegou aqui = todos os imports (native-exec, grade, simfill, bybit-client) subiram.
  const url = new URL(req.url);
  if (url.searchParams.get("health") === "1") {
    return new Response(JSON.stringify({ ok: true, boot: "ok", ts: new Date().toISOString() }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);


  // AUTH: shared-secret enviado pelo pg_cron via header x-engine-secret.
  // Valor armazenado em public.internal_config (RLS deny-all; só service_role lê).
  // Comparação em tempo constante para evitar timing side-channels.
  const provided = req.headers.get("x-engine-secret") ?? "";
  const { data: sec } = await sb.from("internal_config").select("value").eq("key", "engine_tick_secret").maybeSingle();
  const expected = (sec as any)?.value ?? "";
  const okLen = provided.length === expected.length && expected.length > 0;
  let diff = okLen ? 0 : 1;
  if (okLen) {
    for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (diff !== 0) {
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Tier 1 · C — Heartbeat pro watchdog (pg_cron checa a cada minuto).
  await sb.from("internal_config").upsert({
    key: "last_tick_heartbeat", value: new Date().toISOString(),
  });

  // Tier 1 · A — Circuit breaker global calculado UMA vez por tick.
  const marketCircuit = await computeMarketCircuit();

  const { data: estrategias } = await sb.from("config_estrategias").select("*");
  const estMap = new Map<string, Estrategia>((estrategias ?? []).map((e: any) => [e.estrategia, e]));

  const { data: portfolios } = await sb.from("portfolios").select("*").eq("ativo", true);
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const p of portfolios ?? []) {
    try {
      await processPortfolio(sb, p, estMap, marketCircuit);
      results.push({ id: p.id, ok: true });
    } catch (err) {
      results.push({ id: p.id, ok: false, error: String(err).slice(0, 300) });
    }
  }

  return new Response(JSON.stringify({ ok: true, processed: results.length, results }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
