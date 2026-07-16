// Pisos e mínimos compartilhados entre wizard, tela da moeda e motor.
//
// App hoje é Hyperliquid-only. Piso da HL para minOrderValue por trade é ~$10 USDC
// (item 7 da auditoria). Bumpei todo o floor de $5→$10 e ajustei as majors quando
// o piso do notional já é maior que $10.

// Taker HL perps ≈ 0.035%, maker ≈ 0.010%. Ida+volta ≈ 0.045% taker+maker.
// Piso = 2× isso, arredondado, pra garantir margem sobre custos.
export const TP_FLOOR_PCT = 0.15;

// notional mínimo em USDC. HL: $10 hard floor + qty_step × preço de referência.
// SaviSetup usa esta fonte para checar a primeira ordem.
export const MIN_ORDER_USDT: Record<string, number> = {
  BTCUSDT: 110, ETHUSDT: 40, SOLUSDT: 18, BNBUSDT: 10, LTCUSDT: 10,
  XRPUSDT: 10, DOGEUSDT: 10, ADAUSDT: 10, LINKUSDT: 10, AVAXUSDT: 10,
  DOTUSDT: 10, ATOMUSDT: 10, NEARUSDT: 10, UNIUSDT: 10, AAVEUSDT: 10,
  CRVUSDT: 10, MATICUSDT: 10, ARBUSDT: 10, OPUSDT: 10, TRXUSDT: 10,
  SHIB1000USDT: 10,
};

export function minOrderFor(symbol: string): number {
  return MIN_ORDER_USDT[symbol] ?? 10;
}

// TP válido no wizard / tela da moeda.
export function tpBelowFloor(tp_pct: number): boolean {
  return Number(tp_pct) < TP_FLOOR_PCT;
}

// 1ª ordem abaixo do mínimo da exchange para o símbolo.
export function firstOrderBelowMin(firstUsd: number, symbol: string): boolean {
  return Number(firstUsd) > 0 && Number(firstUsd) < minOrderFor(symbol);
}
