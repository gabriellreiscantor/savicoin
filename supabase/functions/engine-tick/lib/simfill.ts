// V4 · B1 — Fills simulados a partir do kline entre ticks, não do preço instantâneo.
// Bybit v5 klines vêm em ORDEM DECRESCENTE do timestamp. Invertemos p/ cronológica.
import { bybitFetch, safeJson, type BybitEnv } from "./bybit-client.ts";

export type SimCandle = { ts: number; open: number; high: number; low: number; close: number };

export async function getKlines1m(symbol: string, sinceMs: number, env: BybitEnv = "mainnet"): Promise<SimCandle[]> {
  const spanMin = Math.max(2, Math.min(60, Math.ceil((Date.now() - sinceMs) / 60000) + 1));
  const r = await bybitFetch(env, `/v5/market/kline?category=linear&symbol=${symbol}&interval=1&limit=${spanMin}`);
  const j = await safeJson(r, `public kline1m ${symbol}`);
  const list: string[][] = j?.result?.list ?? [];
  return list.map((c) => ({
    ts: parseInt(c[0]),
    open: parseFloat(c[1]),
    high: parseFloat(c[2]),
    low: parseFloat(c[3]),
    close: parseFloat(c[4]),
  })).filter((c) => c.ts >= sinceMs - 60000).reverse();
}

export type SimGate = { kind: "tp" | "stop" | "safety"; price: number; extra?: any };

// Percorre candles cronologicamente. Se stop e TP no mesmo candle:
// assume O PIOR — stop primeiro. Safety é aplicado antes de TP dentro do candle,
// pois um preço andando contra você aciona SO antes de reverter.
// Retorna a sequência de gates disparados na ordem em que ocorreram.
export function simulateFills(
  candles: SimCandle[],
  side: "long" | "short",
  gates: SimGate[],
): { fired: SimGate[]; lastClose: number | null } {
  const fired: SimGate[] = [];
  const remaining = gates.slice();
  const isShort = side === "short";
  let lastClose: number | null = null;

  for (const c of candles) {
    lastClose = c.close;
    if (!remaining.length) break;

    // Ordena os disparos que o candle pode acionar. Se low cruza stop E high cruza tp
    // no mesmo minuto, disparamos stop primeiro (pior caso p/ o usuário).
    // Ordem: 1) stop 2) safety 3) tp.
    const order: SimGate["kind"][] = ["stop", "safety", "tp"];
    for (const kind of order) {
      const bucket = remaining.filter((g) => g.kind === kind);
      for (const g of bucket) {
        let hit = false;
        if (kind === "tp") {
          hit = isShort ? c.low <= g.price : c.high >= g.price;
        } else if (kind === "stop") {
          hit = isShort ? c.high >= g.price : c.low <= g.price;
        } else {
          // safety: para long, preço cai até g.price; para short, preço sobe.
          hit = isShort ? c.high >= g.price : c.low <= g.price;
        }
        if (hit) {
          // Gap além do stop não permite preencher ao preço original.
          fired.push(kind === "stop"
            ? {...g,price:isShort ? Math.max(c.open,g.price) : Math.min(c.open,g.price)}
            : g);
          const idx = remaining.indexOf(g);
          if (idx >= 0) remaining.splice(idx, 1);
          // Stop encerra o ciclo → para de processar gates restantes.
          if (kind === "stop" || kind === "tp") return { fired, lastClose };
        }
      }
    }
  }
  return { fired, lastClose };
}

// Taxas Hyperliquid perpetual (VIP0): maker 0.015%, taker 0.045%.
// Base/close a mercado (taker), TP/safety como Limit (maker).
export const FEE = { maker: 0.00015, taker: 0.00045 };

export function feeUsd(notional: number, kind: "taker" | "maker"): number {
  return notional * (kind === "taker" ? FEE.taker : FEE.maker);
}
