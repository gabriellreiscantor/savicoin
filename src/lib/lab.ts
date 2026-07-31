// Escopo LAB × SÉRIO — fonte única do isolamento entre sandbox e operação real.
//
// Regra do projeto: NENHUM número de portfólio is_lab=true pode vazar para o
// dashboard principal, PnL diário principal, assertividade principal, relatórios,
// comparativo, ao-vivo ou incidentes. E o inverso também vale: a aba LAB só
// enxerga is_lab=true.
//
// Por isso o filtro é SEMPRE explícito (`.eq("is_lab", ...)`) nos dois lados —
// nunca confiando no default `false` da coluna.

import type { PostgrestFilterBuilder } from "@supabase/postgrest-js";

export type Escopo = "lab" | "serio";

/**
 * Aplica o filtro de escopo numa query sobre `portfolios`.
 * Use em TODA query de portfólio, dos dois lados.
 */
export function scopePortfolios<T extends { eq: (col: string, val: unknown) => T }>(
  query: T,
  escopo: Escopo,
): T {
  return query.eq("is_lab", escopo === "lab");
}

/** Tipos de ordem que representam FECHAMENTO de ciclo (entram em assertividade/PnL). */
export const TIPOS_FECHAMENTO = ["tp", "stop", "flatten_manual", "flatten_feed_morto", "flatten_guard", "close_manual"] as const;

export function isFechamento(tipo: string): boolean {
  return (TIPOS_FECHAMENTO as readonly string[]).includes(tipo);
}

/** Estratégias com sufixo `_lab` só existem dentro do sandbox — nunca no wizard sério. */
export function isEstrategiaLab(key: string): boolean {
  return /_lab$/.test(String(key ?? ""));
}

// ---------------------------------------------------------------------------
// Métricas compartilhadas — mesma matemática do dashboard principal, para que
// o mini-dashboard do LAB não seja uma segunda implementação divergente.
// ---------------------------------------------------------------------------

export type EstadoLike = {
  portfolio_id: string; symbol: string; ciclo_ativo: boolean;
  lado: string | null; preco_medio: number | null; qtd_total: number | null;
};
export type SnapLike = { portfolio_id: string; symbol: string; price: number | null };
export type CfgLike = { portfolio_id: string; symbol: string; alavancagem?: number | null };
export type OrdemLike = { portfolio_id: string; pnl_usd: number | null; created_at: string; tipo: string };

/** Mark-to-market das posições abertas, por portfólio. */
export function unrealizedByPortfolio(
  estados: EstadoLike[],
  snaps: SnapLike[],
  cfgs: CfgLike[],
): Record<string, { pnl: number; abertas: number }> {
  const cfgIdx = new Map<string, CfgLike>();
  for (const c of cfgs) cfgIdx.set(`${c.portfolio_id}|${c.symbol}`, c);
  const snapIdx = new Map<string, SnapLike>();
  for (const s of snaps) snapIdx.set(`${s.portfolio_id}|${s.symbol}`, s);

  const out: Record<string, { pnl: number; abertas: number }> = {};
  for (const e of estados) {
    if (!e.ciclo_ativo || !e.preco_medio || !e.qtd_total) continue;
    const snap = snapIdx.get(`${e.portfolio_id}|${e.symbol}`);
    const price = snap?.price != null ? Number(snap.price) : null;
    if (price == null) continue;
    const avg = Number(e.preco_medio);
    const qty = Number(e.qtd_total);
    const alav = Number(cfgIdx.get(`${e.portfolio_id}|${e.symbol}`)?.alavancagem ?? 1);
    const isShort = e.lado === "short";
    const pnl = ((isShort ? avg - price : price - avg) / avg) * (avg * qty) * alav;
    const rec = (out[e.portfolio_id] ||= { pnl: 0, abertas: 0 });
    rec.pnl += pnl;
    rec.abertas += 1;
  }
  return out;
}

/** Assertividade: wins ÷ fechamentos. `pct` só é confiável com amostra ≥ 10. */
export function hitRate(ordens: OrdemLike[]): { pct: number | null; wins: number; total: number } {
  const closed = ordens.filter((o) => isFechamento(o.tipo) && o.pnl_usd != null);
  const wins = closed.filter((o) => Number(o.pnl_usd) > 0).length;
  return { pct: closed.length > 0 ? (wins / closed.length) * 100 : null, wins, total: closed.length };
}

/** Estatísticas de fechamento (ganhas/perdidas/profit factor). */
export function closedStats(ordens: OrdemLike[]) {
  const closed = ordens.filter((o) => isFechamento(o.tipo) && o.pnl_usd != null);
  const wins = closed.filter((o) => Number(o.pnl_usd) > 0);
  const losses = closed.filter((o) => Number(o.pnl_usd) < 0);
  const grossWin = wins.reduce((a, o) => a + Number(o.pnl_usd), 0);
  const grossLoss = Math.abs(losses.reduce((a, o) => a + Number(o.pnl_usd), 0));
  return {
    total: closed.length,
    wins: wins.length,
    losses: losses.length,
    grossWin,
    grossLoss,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
  };
}
