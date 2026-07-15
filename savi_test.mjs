import { gerarSetup, MAX_GRID_PCT, pisoCapitalPorMoeda, SAVISETUP_ESTRATEGIAS } from "./src/lib/savisetup.ts";
import { minOrderFor } from "./src/lib/validators.ts";

const capitais = [100, 200, 500, 1000, 1500, 3000, 5000, 16000];
const motores = ["spot", "perp1x"];
let fail = 0;

console.log("piso ai solo:", pisoCapitalPorMoeda(SAVISETUP_ESTRATEGIAS.ai, false).toFixed(0));
console.log("piso ai hedge:", pisoCapitalPorMoeda(SAVISETUP_ESTRATEGIAS.ai, true).toFixed(0));
console.log("piso millionaire solo:", pisoCapitalPorMoeda(SAVISETUP_ESTRATEGIAS.millionaire, false).toFixed(0));
console.log("piso millionaire hedge:", pisoCapitalPorMoeda(SAVISETUP_ESTRATEGIAS.millionaire, true).toFixed(0));
console.log("piso bull_ai solo:", pisoCapitalPorMoeda(SAVISETUP_ESTRATEGIAS.bull_ai, false).toFixed(0));

for (const motor of motores) {
  for (const cap of capitais) {
    const r = gerarSetup({ capitalUsd: cap, motor });
    const line = `[${motor} $${cap}] valido=${r.valido} est=${r.estrategia} hedge=${r.hedge} n=${r.moedas.length} pct=${r.pctCapitalEmGrade}% custo=$${r.custoGradeTotal} ${r.motivoInvalido ?? ""}`;
    console.log(line);
    if (r.valido) {
      if (r.pctCapitalEmGrade > MAX_GRID_PCT * 100 + 0.5) { console.error("  FAIL pct > 40"); fail++; }
      for (const m of r.moedas) {
        if (m.firstOrderUsd < minOrderFor(m.symbol) - 0.01) { console.error("  FAIL FO<min", m); fail++; }
      }
      if (motor === "spot" && r.hedge) { console.error("  FAIL spot com hedge"); fail++; }
    }
  }
}
console.log(fail === 0 ? "OK" : `FAIL ${fail}`);
process.exit(fail === 0 ? 0 : 1);
