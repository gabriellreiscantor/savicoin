// Regressão TRAILING DD — cenário sintético: sobe 20% e cai 30% do pico.
import { simular, type PortfolioSimConfig } from "../src/lib/backtest-engine";

const cfg: PortfolioSimConfig = {
  capital_usd: 1000,
  hedge_mode: false,
  stop_loss_pct: 50,
  modo: { max_so: 6, base_pct: 1, desvio_pct: 1.0, mult_desvio: 1.2, mult_volume: 1.4, tp_pct: 1.0 },
  moedas: [{
    symbol: "SYNTH", first_order_long_usd: 20, first_order_short_usd: 0,
    alavancagem: 3, posicao: "long", dobrar_long: false, dobrar_short: false,
  }],
  guards: { equity_guard_cut_loss_usd: 0, trailing_dd_pct: 15, perda_maxima_dia_usd: 0, candlesPerDay: 24 },
};

// 100 candles: rampa +20% até 60, depois queda -30% do pico até 100
const N = 100, peakIdx = 60;
const precos = Array.from({ length: N }, (_, i) => {
  if (i <= peakIdx) return 1 + (0.20 * i / peakIdx);
  const frac = (i - peakIdx) / (N - 1 - peakIdx);
  return 1.20 * (1 - 0.30 * frac);
});

console.log("=== REGRESSÃO TRAILING DD ===");
console.log(`candles: ${N} · pico candle ${peakIdx} (+20%) · fundo -16% do inicial`);
console.log(`guard: trailing_dd_pct=15% · capital=$1000 · long-only 3x`);
console.log("");

const r = simular(cfg, precos, 1.0);

console.log(`guardHit           : ${r.totais.guardHit}`);
console.log(`guardHitAtCandle   : ${r.totais.guardHitAtCandle}`);
console.log(`killSwitchTripped  : ${r.totais.killSwitchTripped}`);
console.log(`equityMin %        : ${r.totais.equityMinPct.toFixed(2)}%`);
console.log(`pnl_total          : $${r.totais.pnl_total.toFixed(2)}`);
console.log(`stops              : ${r.totais.stops}`);
console.log(`equity peak/final  : $${Math.max(...r.equityCurve).toFixed(2)} / $${r.equityCurve[r.equityCurve.length - 1].toFixed(2)}`);
const peakVal = Math.max(...r.equityCurve);
const ddAtHit = r.totais.guardHitAtCandle != null
  ? ((peakVal - r.equityCurve[r.totais.guardHitAtCandle]) / peakVal) * 100
  : null;
console.log(`dd @ hit           : ${ddAtHit?.toFixed(2)}%`);
console.log("");

// Cenário 2 — sem crash (só rampa): NÃO deve disparar
const precos2 = Array.from({ length: N }, (_, i) => 1 + (0.10 * i / (N - 1)));
const r2 = simular(cfg, precos2, 1.0);
console.log("=== CONTROLE (rampa +10%, sem crash) ===");
console.log(`guardHit           : ${r2.totais.guardHit}`);
console.log(`pnl_total          : $${r2.totais.pnl_total.toFixed(2)}`);
console.log("");

// Asserts
const pass1 = r.totais.guardHit === "trailing_dd" && r.totais.guardHitAtCandle! > peakIdx;
const pass2 = r2.totais.guardHit === null;
console.log(`ASSERT trailing_dd disparou pós-pico : ${pass1 ? "OK" : "FAIL"}`);
console.log(`ASSERT controle não disparou         : ${pass2 ? "OK" : "FAIL"}`);
if (!pass1 || !pass2) process.exit(1);
console.log("\n✅ REGRESSÃO OK");
