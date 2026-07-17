// Estratégias CoinTech2u parity — helpers de UI + cálculo.
import { montarGrade, camadasTotais } from "../../supabase/functions/_shared/grade.ts";
export { montarGrade, camadasTotais };
export type Estrategia = {
  estrategia: string;
  label: string;
  camadas: number;
  mult_volume: number;
  mult_desvio: number;
  desvio_pct: number;
  tp_pct: number;
  lados: string;
};

export type MoedaConfig = {
  id?: string;
  portfolio_id: string;
  symbol: string;
  posicao: "long+short" | "long" | "short";
  estrategia: string;
  first_order_long_usd: number;
  first_order_short_usd: number;
  alavancagem: number;
  sl_usd: number | null;
  dobrar_long: boolean;
  dobrar_short: boolean;
};

// Soma da grade completa em USD para uma 1ª ordem dada.
// maxSoOverride é número de SOs (4 = base + 4 SOs), igual ao campo do portfólio e ao engine.
export function gradeTotalUsd(firstUsd: number, est: Estrategia, dobrar: boolean, maxSoOverride?: number | null): number {
  return montarGrade({
    firstOrderUsd: firstUsd,
    estrategia: est,
    maxSoOverride,
    dobrarPrimeira: dobrar,
  }).totalUsd;
}

// Orçamento por moeda: long+short (× 2 se qualquer dobrar).
export function orcamentoMoeda(cfg: MoedaConfig, est: Estrategia, maxSoOverride?: number | null): number {
  const long = cfg.posicao !== "short" ? gradeTotalUsd(cfg.first_order_long_usd, est, cfg.dobrar_long, maxSoOverride) : 0;
  const short = cfg.posicao !== "long" ? gradeTotalUsd(cfg.first_order_short_usd, est, cfg.dobrar_short, maxSoOverride) : 0;
  return long + short;
}

// Orçamento de MARGEM (capital comprometido) — diferente do notional acima.
// ⚠️ Esta função por-moeda ASSUME hedge (soma long+short) — não use pra agregar portfólio.
// Pra agregado use `piorCasoMargemPortfolio`, que respeita one-way (Hyperliquid): pior caso
// é MAX(long, short)/lev por moeda, porque os dois lados nunca ficam abertos ao mesmo tempo.
// Somar cegamente por moeda no dashboard já causou o bug do aviso de super-alocação 3×.
export function piorCasoMargemMoeda(cfg: MoedaConfig, est: Estrategia, maxSoOverride?: number | null): number {
  const teto = Math.max(1, Math.floor(Number(est.camadas) || 1)) - 1;
  const effOv = maxSoOverride == null ? null : Math.min(Number(maxSoOverride), teto);
  const notional = orcamentoMoeda(cfg, est, effOv);
  const lev = Math.max(1, Number(cfg.alavancagem) || 1);
  return notional / lev;
}

// FONTE ÚNICA da agregação por portfólio. Todo call-site em dashboard / relatorios /
// otimizador / comparativo DEVE usar esta função — não somar `piorCasoMargemMoeda` na mão.
export function piorCasoMargemPortfolio(
  portfolio: { hedge_mode?: boolean | null; max_so_override?: number | null },
  cfgs: MoedaConfig[],
  estrategias: Record<string, Estrategia>,
): number {
  const hedge = !!portfolio.hedge_mode;
  const maxSoOverride = portfolio.max_so_override != null ? Number(portfolio.max_so_override) : null;
  let total = 0;
  for (const cfg of cfgs) {
    const est = estrategias[cfg.estrategia];
    if (!est) continue;
    const teto = Math.max(1, Math.floor(Number(est.camadas) || 1)) - 1;
    const effOv = maxSoOverride == null ? null : Math.min(maxSoOverride, teto);
    const lev = Math.max(1, Number(cfg.alavancagem) || 1);
    const longNot = cfg.posicao !== "short" ? gradeTotalUsd(cfg.first_order_long_usd, est, cfg.dobrar_long, effOv) : 0;
    const shortNot = cfg.posicao !== "long" ? gradeTotalUsd(cfg.first_order_short_usd, est, cfg.dobrar_short, effOv) : 0;
    // one-way (Hyperliquid): MAX. hedge nativo: SUM.
    const notional = hedge ? (longNot + shortNot) : Math.max(longNot, shortNot);
    total += notional / lev;
  }
  return total;
}

// Proporção SL / grade → tom.
export function slTone(slUsd: number | null | undefined, orc: number): "safe" | "warn" | "danger" | "empty" {
  if (!slUsd || orc <= 0) return "empty";
  const r = slUsd / orc;
  if (r <= 1.5) return "safe";
  if (r <= 3) return "warn";
  return "danger";
}

// Liquidação estimada com base em alavancagem e camada máxima.
// Aprox: preço médio recua ~(100/alav) % antes de liquidar; com grade cheia a exposição cresce,
// mas o preço médio também melhora — usamos aproximação de 100/alav como % do preço médio corrente.
export function liquidacaoPct(alav: number): number {
  return Math.max(1, 100 / Math.max(1, alav));
}
