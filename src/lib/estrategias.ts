// Estratégias CoinTech2u parity — helpers de UI + cálculo.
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
// camadasOverride: quando o portfólio define max_so_override, o engine usa esse número
// de camadas em vez do padrão da estratégia — o orçamento vivo precisa espelhar.
export function gradeTotalUsd(firstUsd: number, est: Estrategia, dobrar: boolean, camadasOverride?: number | null): number {
  const first = firstUsd * (dobrar ? 2 : 1);
  const camadas = Math.max(1, camadasOverride ?? est.camadas);
  let sum = first;
  for (let i = 1; i < camadas; i++) sum += first * Math.pow(est.mult_volume, i);
  return sum;
}

// Orçamento por moeda: long+short (× 2 se qualquer dobrar).
export function orcamentoMoeda(cfg: MoedaConfig, est: Estrategia, camadasOverride?: number | null): number {
  const long = cfg.posicao !== "short" ? gradeTotalUsd(cfg.first_order_long_usd, est, cfg.dobrar_long, camadasOverride) : 0;
  const short = cfg.posicao !== "long" ? gradeTotalUsd(cfg.first_order_short_usd, est, cfg.dobrar_short, camadasOverride) : 0;
  return long + short;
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
