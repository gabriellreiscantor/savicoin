// Pisos e mínimos compartilhados entre wizard, tela da moeda e motor.

// Base taker Bybit linear ≈ 0.055%; TP limit maker ≈ 0.02%. Ida+volta ≈ 0.075%.
// Piso = 2× isso para garantir margem sobre custos (não apenas empatar).
export const TP_FLOOR_PCT = 0.15;

// Ordem mínima aproximada em USDT (Bybit linear perp, notional ≈ min qty × preço de referência).
// Mantido em um único lugar; wizard e tela da moeda consomem daqui.
export const MIN_ORDER_USDT: Record<string, number> = {
  BTCUSDT: 110, ETHUSDT: 40, SOLUSDT: 5, BNBUSDT: 12, XRPUSDT: 5,
  DOGEUSDT: 5, ADAUSDT: 5, LINKUSDT: 5, AVAXUSDT: 5, DOTUSDT: 5,
  ATOMUSDT: 5, NEARUSDT: 5, UNIUSDT: 5, AAVEUSDT: 5, CRVUSDT: 5,
  LTCUSDT: 5, MATICUSDT: 5, ARBUSDT: 5, OPUSDT: 5, TRXUSDT: 5,
};

export function minOrderFor(symbol: string): number {
  return MIN_ORDER_USDT[symbol] ?? 5;
}

// TP válido no wizard / tela da moeda.
export function tpBelowFloor(tp_pct: number): boolean {
  return Number(tp_pct) < TP_FLOOR_PCT;
}

// 1ª ordem abaixo do mínimo da exchange para o símbolo.
export function firstOrderBelowMin(firstUsd: number, symbol: string): boolean {
  return Number(firstUsd) > 0 && Number(firstUsd) < minOrderFor(symbol);
}
