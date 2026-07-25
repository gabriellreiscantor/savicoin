// Teste de aceite do harness corrigido.
// PRÉ-REQUISITO obrigatório antes de qualquer novo veredito de estratégia.
// Roda a config `ai` de produção nos 5 cenários de crash usando:
//   (A) engine antigo unificado (`simular`) — referência da verdade
//   (B) engine novo multi-série (`simularSavi1Multi`) — harness corrigido
// Aceite: |A - B| < 1pp de PnL% em cada cenário. Se falhar, ABORTA.

import { simular } from "../src/lib/backtest-engine";
import { simularSavi1Multi, type Savi1SimConfig } from "../src/lib/backtest-engine-savi1";
import { SCENARIOS } from "../src/lib/backtest-scenarios";

const CAPITAL = 500;
const ALAV = 3;
const MOEDAS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const FO_POR_MOEDA = Math.floor((CAPITAL * 0.10) / MOEDAS.length * 100) / 100; // 16.66
const AI = { max_so: 4, base_pct: 0, desvio_pct: 1.5, mult_desvio: 1.5, mult_volume: 1.5, tp_pct: 1.5 };
const TOLERANCIA_PP = 1.0;

const CRASH_KEYS = ["covid-2020", "china-ban-2021", "luna-2022", "ftx-2022", "flash-crash-2024"];

function cfgOld() {
  return {
    capital_usd: CAPITAL, hedge_mode: true, stop_loss_pct: 6, modo: AI,
    moedas: MOEDAS.map((s) => ({
      symbol: s, first_order_long_usd: FO_POR_MOEDA, first_order_short_usd: FO_POR_MOEDA,
      alavancagem: ALAV, posicao: "long+short" as const, dobrar_long: false, dobrar_short: false,
    })),
    guards: { equity_guard_cut_loss_usd: CAPITAL * 0.70, trailing_dd_pct: 15, perda_maxima_dia_usd: CAPITAL * 0.07, candlesPerDay: 24 },
  };
}
function cfgNew(): Savi1SimConfig {
  return {
    capital_usd: CAPITAL, hedge_mode: true, stop_loss_pct: 6, modo: AI,
    moedas: MOEDAS.map((s) => ({
      symbol: s, first_order_long_usd: FO_POR_MOEDA, first_order_short_usd: FO_POR_MOEDA,
      alavancagem: ALAV, posicao: "long+short" as const, dobrar_long: false, dobrar_short: false,
    })),
    guards: { equity_guard_cut_loss_usd: CAPITAL * 0.70, trailing_dd_pct: 15, perda_maxima_dia_usd: CAPITAL * 0.07, candlesPerDay: 24 },
    savi1: {}, // flags off — comportamento clássico ai
  };
}

console.log(`\n=== TESTE DE ACEITE DO HARNESS (tolerância ±${TOLERANCIA_PP}pp) ===\n`);
console.log(`${"Cenário".padEnd(38)} ${"Old %".padStart(9)} ${"New %".padStart(9)} ${"Δpp".padStart(7)}  Guard(old→new)  ✓`);
console.log("-".repeat(100));

let falhou = false;
for (const key of CRASH_KEYS) {
  const cen = SCENARIOS.find((s) => s.key === key)!;
  // Old: 1 série + altBeta interno replicando 3 coins simétricas
  const rOld = simular(cfgOld(), cen.precos, cen.altBeta);
  const oldPct = (rOld.totais.pnl_total / CAPITAL) * 100;

  // New: engine antigo aplica altBeta a TODAS as 3 moedas (só suporta 1 série interna).
  // Para acceptance semântico, replicamos: 3 séries idênticas com altBeta baked-in.
  const serie = cen.precos.map((p) => 1 + (p - 1) * cen.altBeta);
  const precosPorMoeda = [serie, serie, serie];
  const rNew = simularSavi1Multi(cfgNew(), precosPorMoeda);
  const newPct = (rNew.pnl_total / CAPITAL) * 100;


  const delta = Math.abs(oldPct - newPct);
  const ok = delta < TOLERANCIA_PP;
  if (!ok) falhou = true;
  console.log(`${cen.nome.padEnd(38)} ${oldPct.toFixed(2).padStart(9)} ${newPct.toFixed(2).padStart(9)} ${delta.toFixed(2).padStart(7)}  ${String(rOld.totais.guardHit ?? "-").padEnd(12)}→${String(rNew.guardHit ?? "-").padEnd(12)} ${ok ? "✅" : "❌"}`);
}

console.log("-".repeat(100));
if (falhou) {
  console.error(`\n❌ HARNESS FALHOU NO ACEITE — divergência > ${TOLERANCIA_PP}pp em pelo menos um cenário.`);
  console.error(`   NÃO USAR o harness para veredito até corrigir.`);
  process.exit(1);
}
console.log(`\n✅ HARNESS APROVADO — reproduz o engine antigo dentro de ±${TOLERANCIA_PP}pp em todos os cenários.`);
console.log(`   Liberado para rodar variantes (walk-forward, platô, hold-out) com números confiáveis.`);
