// Execução nativa na Bybit (Fase 2C · itens 1 e 2 do patch V3 Edge).
// Só entra quando portfolio.execucao_modo ∈ {testnet, mainnet} e há credencial vinculada.
// Substitui totalmente o fluxo local de TP/SL/safety em native mode:
//  - base como Market
//  - TP/SL nativos reduce-only via /v5/position/trading-stop (fecha na latência da Bybit, não do tick)
//  - camadas de safety como Limit PostOnly (maker) já pré-postadas
//  - reconciliação de fills lê /v5/position/list a cada tick
// Fail-safe: qualquer falha derruba execucao_modo → dry_run e loga evento SEVERO.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  type BybitCreds,
  type BybitEnv,
  cancelAll,
  getOpenOrders,
  getOrderHistory,
  placeOrder,
  setTradingStop,
} from "./bybit-client.ts";

type SB = ReturnType<typeof createClient>;
type GradeLevel = {
  idx: number; trigger_pct: number; valor_usd: number; executado: boolean;
  order_link_id?: string; price?: number;
};

const HOSTS: Record<BybitEnv, string> = {
  testnet: "https://api-testnet.bybit.com",
  mainnet: "https://api.bybit.com",
};

// Cache: portfolio_id → { creds, env }. TTL curto (por tick do engine é ok).
const credsCache = new Map<string, { creds: BybitCreds; ts: number }>();

export async function loadCreds(sb: SB, portfolio: any): Promise<BybitCreds | null> {
  if (!portfolio.credential_id || portfolio.execucao_modo === "dry_run") return null;
  const cached = credsCache.get(portfolio.id);
  if (cached && Date.now() - cached.ts < 60_000) return cached.creds;
  const { data, error } = await sb
    .from("exchange_credentials")
    .select("api_key,api_secret,env")
    .eq("id", portfolio.credential_id)
    .maybeSingle();
  if (error || !data) return null;
  // Se o portfólio pede mainnet mas a credencial é testnet (ou vice-versa),
  // manda o portfólio de volta para dry_run.
  if ((data as any).env !== portfolio.execucao_modo) {
    await sb.from("portfolios").update({ execucao_modo: "dry_run" }).eq("id", portfolio.id);
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: `execucao_modo=${portfolio.execucao_modo} não bate com credencial (env=${(data as any).env}). Voltando para simulação.`,
    });
    return null;
  }
  const creds: BybitCreds = {
    api_key: (data as any).api_key,
    api_secret: (data as any).api_secret,
    env: (data as any).env as BybitEnv,
  };
  credsCache.set(portfolio.id, { creds, ts: Date.now() });
  return creds;
}

async function panic(sb: SB, portfolio: any, symbol: string, err: unknown) {
  const msg = String(err instanceof Error ? err.message : err).slice(0, 300);
  credsCache.delete(portfolio.id);
  await sb.from("portfolios").update({ execucao_modo: "dry_run" }).eq("id", portfolio.id);
  await sb.from("eventos_log").insert({
    portfolio_id: portfolio.id, nivel: "error",
    mensagem: `[NATIVE ${symbol}] falha grave → execução voltou para simulação. ${msg}`,
  });
}

function bybitOk(res: any): boolean {
  return res && res.retCode === 0;
}

// Hedge on Bybit: positionIdx 1=long, 2=short. One-way: positionIdx 0.
function pIdxFor(portfolio: any, side: "long" | "short"): 0 | 1 | 2 {
  return portfolio.hedge_mode ? (side === "short" ? 2 : 1) : 0;
}

async function getPositionByIdx(creds: BybitCreds, symbol: string, positionIdx: 0 | 1 | 2) {
  const ts = Date.now().toString();
  const recvWindow = "5000";
  const query = new URLSearchParams({ category: "linear", symbol }).toString();
  const preSign = ts + creds.api_key + recvWindow + query;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(creds.api_secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(preSign));
  const sign = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const url = `${HOSTS[creds.env]}/v5/position/list?${query}`;
  const res = await fetch(url, {
    headers: {
      "X-BAPI-API-KEY": creds.api_key,
      "X-BAPI-TIMESTAMP": ts,
      "X-BAPI-RECV-WINDOW": recvWindow,
      "X-BAPI-SIGN": sign,
    },
  });
  const j = await res.json();
  const list: any[] = j?.result?.list ?? [];
  return list.find((p) => Number(p.positionIdx) === positionIdx) ?? list[0] ?? null;
}


async function getPosition(creds: BybitCreds, symbol: string, positionIdx: 1 | 2) {
  const r = await fetch(`${HOSTS[creds.env]}/v5/market/tickers?category=linear&symbol=${symbol}`);
  // Position endpoint precisa ser assinado; usamos placeOrder helper... na verdade GET.
  // Reutilizamos padrão do bybit-client, mas endpoint público de position não existe → assinar.
  // Para manter o módulo enxuto, chamamos direto aqui.
  await r.text(); // consome sem uso; poderia ser removido, mantido só p/ não deixar tempo sem yield.
  const ts = Date.now().toString();
  const recvWindow = "5000";
  const query = new URLSearchParams({ category: "linear", symbol }).toString();
  const preSign = ts + creds.api_key + recvWindow + query;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(creds.api_secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(preSign));
  const sign = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const url = `${HOSTS[creds.env]}/v5/position/list?${query}`;
  const res = await fetch(url, {
    headers: {
      "X-BAPI-API-KEY": creds.api_key,
      "X-BAPI-TIMESTAMP": ts,
      "X-BAPI-RECV-WINDOW": recvWindow,
      "X-BAPI-SIGN": sign,
    },
  });
  const j = await res.json();
  const list: any[] = j?.result?.list ?? [];
  return list.find((p) => p.positionIdx === positionIdx) ?? null;
}

// Executa abertura nativa: market base + trading-stop + camadas PostOnly.
// Retorna true em sucesso; false se caiu no panic().
export async function nativeOpenCycle(
  sb: SB,
  portfolio: any,
  moeda: any,
  cfg: any,
  est: any,
  side: "long" | "short",
  first_usd: number,
  price: number,
  grade: GradeLevel[],
  creds: BybitCreds,
): Promise<boolean> {
  const symbol: string = moeda.symbol;
  const isShort = side === "short";
  const positionIdx: 1 | 2 = isShort ? 2 : 1;
  const orderSide = isShort ? "Sell" : "Buy";
  const qtyBase = (first_usd / price).toFixed(3);

  try {
    // 1) Market base
    const linkBase = `sav-${moeda.id}-b-${Date.now()}`;
    const resBase = await placeOrder(creds, {
      symbol, side: orderSide, orderType: "Market",
      qty: qtyBase, positionIdx, orderLinkId: linkBase, timeInForce: "IOC",
    });
    if (!bybitOk(resBase)) throw new Error(`base: ${resBase?.retMsg}`);

    // 2) TP nativo reduce-only (SL só se sl_usd não estiver definido → usamos SL % do portfólio)
    const tpPct = Number(est.tp_pct) / 100;
    const tpPrice = isShort ? price * (1 - tpPct) : price * (1 + tpPct);
    const slPctPort = Number(portfolio.stop_loss_pct ?? 0) / 100;
    // sl_usd é por posição, difícil traduzir para preço → só aplicamos SL nativo se houver SL %.
    const slPrice = slPctPort > 0
      ? (isShort ? price * (1 + slPctPort) : price * (1 - slPctPort))
      : undefined;

    const resTs = await setTradingStop(creds, {
      symbol, positionIdx,
      takeProfit: tpPrice.toPrecision(6),
      stopLoss: slPrice ? slPrice.toPrecision(6) : "0",
      tpTriggerBy: "LastPrice", slTriggerBy: "LastPrice",
    });
    if (!bybitOk(resTs)) throw new Error(`trading-stop: ${resTs?.retMsg}`);

    // 3) Camadas de safety como PostOnly limit (maker) — pré-postadas.
    // Cada camada: preço = preco_medio ± trigger_pct; quantidade = valor_usd / preço.
    for (const g of grade) {
      const trigger = isShort
        ? price * (1 + g.trigger_pct / 100)
        : price * (1 - g.trigger_pct / 100);
      const qty = (g.valor_usd / trigger).toFixed(3);
      const link = `sav-${moeda.id}-s${g.idx}-${Date.now()}`;
      const resLim = await placeOrder(creds, {
        symbol, side: orderSide, orderType: "Limit",
        qty, price: trigger.toPrecision(6),
        positionIdx, orderLinkId: link, timeInForce: "PostOnly",
      });
      // 30208 = "Order not modified because postonly would take" — reprice? Por ora, ignora e loga.
      if (!bybitOk(resLim)) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[NATIVE ${symbol}] SO ${g.idx} não postada (${resLim?.retMsg}). Vai continuar sem essa camada.`,
        });
      } else {
        g.order_link_id = link;
        g.price = trigger;
      }
    }

    await sb.from("ordens_log").insert({
      portfolio_id: portfolio.id, symbol, tipo: "base",
      lado: side, qtd: parseFloat(qtyBase), preco: price, dry_run: false,
    });
    await sb.from("moedas_estado").update({
      ciclo_ativo: true, lado: side, preco_medio: price,
      qtd_total: parseFloat(qtyBase), so_usadas: 0, grade,
    }).eq("id", moeda.id);
    return true;
  } catch (err) {
    await panic(sb, portfolio, symbol, err);
    // best-effort: cancela ordens que possam ter ficado abertas.
    try { await cancelAll(creds, symbol); } catch { /* noop */ }
    return false;
  }
}

// Reconcilia posição em ciclo ativo: detecta fills de safety, TP ou SL.
export async function nativeReconcile(
  sb: SB,
  portfolio: any,
  moeda: any,
  creds: BybitCreds,
) {
  const symbol: string = moeda.symbol;
  const lado: "long" | "short" = moeda.lado === "short" ? "short" : "long";
  const positionIdx: 1 | 2 = lado === "short" ? 2 : 1;

  try {
    const pos = await getPosition(creds, symbol, positionIdx);
    const size = parseFloat(pos?.size ?? "0");
    const avgPrice = parseFloat(pos?.avgPrice ?? "0");
    const localQty = Number(moeda.qtd_total ?? 0);

    // Ciclo fechou (TP ou SL nativo bateu).
    if (size === 0 && localQty > 0) {
      const closedPnl = parseFloat(pos?.curRealisedPnl ?? "0");
      const tipo = closedPnl >= 0 ? "tp" : "stop";
      await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo,
        lado, qtd: localQty, preco: avgPrice || Number(moeda.preco_medio),
        pnl_usd: closedPnl, dry_run: false,
      });
      await sb.from("portfolios").update({
        lucro_acumulado: Number(portfolio.lucro_acumulado) + closedPnl,
        ...(closedPnl < 0 ? { perda_dia: Number(portfolio.perda_dia) + Math.abs(closedPnl) } : {}),
      }).eq("id", portfolio.id);
      const patch: any = {
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0,
        grade: null,
        lucro_moeda: Number(moeda.lucro_moeda) + closedPnl,
      };
      if (tipo === "tp") { patch.ciclos = moeda.ciclos + 1; patch.recuperacao_ativa = false; }
      else { patch.stops = moeda.stops + 1; }
      await sb.from("moedas_estado").update(patch).eq("id", moeda.id);
      // Cancela quaisquer limits que ainda estejam abertos.
      try { await cancelAll(creds, symbol); } catch { /* noop */ }
      return;
    }

    // Safety layer(s) fillaram — size cresceu.
    if (size > localQty + 1e-9) {
      const grade: GradeLevel[] = moeda.grade ?? [];
      // Marca como executadas as camadas cujo preço já foi cruzado.
      const price = avgPrice || Number(moeda.preco_medio);
      for (const g of grade) {
        if (!g.executado && g.price != null) {
          const cruzou = lado === "short" ? price >= g.price : price <= g.price;
          if (cruzou) g.executado = true;
        }
      }
      const soUsadas = grade.filter((g) => g.executado).length;
      await sb.from("moedas_estado").update({
        preco_medio: avgPrice, qtd_total: size, so_usadas: soUsadas, grade,
      }).eq("id", moeda.id);
    }
  } catch (err) {
    await panic(sb, portfolio, symbol, err);
  }
}
