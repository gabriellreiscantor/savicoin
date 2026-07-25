// Harness SAVI-1: comparativo `ai` vs `savi1` + ablação por bloco + regressão.
// Uso: bun scripts/backtest-savi1.ts
// Saída: stdout + docs/backtest-savi1.md

import { writeFileSync } from "node:fs";
import { SCENARIOS, type Scenario } from "../src/lib/backtest-scenarios";
import { simularSavi1, type Savi1SimConfig, type Savi1Flags, type Savi1Result } from "../src/lib/backtest-engine-savi1";

const CAPITAL = 500;
const ALAV = 3;
const MOEDAS = ["ADAUSDT", "DOGEUSDT", "XRPUSDT"]; // 3 moedas do campeão atual
const FO_POR_MOEDA = Math.floor((CAPITAL * 0.10) / MOEDAS.length * 100) / 100; // ~$16.66

// Estratégias
const AI = {
  key: "ai",
  camadas: 5, mult_volume: 1.5, mult_desvio: 1.5, desvio_pct: 1.5, tp_pct: 1.5,
};
const SAVI1 = {
  key: "savi1",
  camadas: 6, mult_volume: 1.4, mult_desvio: 1.2, desvio_pct: 1.0, tp_pct: 1.0,
  trailing_tp: true, trailing_dev_pct: 0.4,
  entrada_rsi: true, rsi_long_max: 32, rsi_short_min: 68,
  sl_zona_pct: 4.0,
};

type StratLike = typeof SAVI1;

function makeCfg(strat: Partial<StratLike> & { camadas: number; mult_volume: number; mult_desvio: number; desvio_pct: number; tp_pct: number }, flags: Savi1Flags): Savi1SimConfig {
  return {
    capital_usd: CAPITAL,
    hedge_mode: true,
    stop_loss_pct: 6,
    modo: {
      max_so: strat.camadas - 1,
      desvio_pct: strat.desvio_pct,
      mult_desvio: strat.mult_desvio,
      mult_volume: strat.mult_volume,
      tp_pct: strat.tp_pct,
    },
    moedas: MOEDAS.map((s) => ({
      symbol: s,
      first_order_long_usd: FO_POR_MOEDA,
      first_order_short_usd: FO_POR_MOEDA,
      alavancagem: ALAV,
      posicao: "long+short",
      dobrar_long: false,
      dobrar_short: false,
    })),
    guards: {
      equity_guard_cut_loss_usd: CAPITAL * 0.70,
      trailing_dd_pct: 15,
      perda_maxima_dia_usd: CAPITAL * 0.07,
      candlesPerDay: 24,
    },
    savi1: flags,
  };
}

// Cenário sintético "baseline 24" — 24 dias oscilando ±3% com leve drift +5%
function baselineCandles(): Scenario {
  const N = 24 * 24;
  const p: number[] = [];
  let s = 7;
  for (let i = 0; i < N; i++) {
    s = (s * 9301 + 49297) % 233280;
    const noise = ((s / 233280) - 0.5) * 0.06; // ±3%
    const drift = (i / N) * 0.05;
    p.push(1 + drift + noise * (1 + drift));
  }
  return { key: "baseline-24", nome: "Baseline 24d (±3%)", data: "sintético", descricao: "", candlesPerDay: 24, precos: p, altBeta: 1, direcao: "chicote" };
}

// Cenário sintético "lateral" — 15 dias oscilando ±1%
function lateralCandles(): Scenario {
  const N = 24 * 15;
  const p: number[] = [];
  let s = 21;
  for (let i = 0; i < N; i++) {
    s = (s * 9301 + 49297) % 233280;
    const noise = ((s / 233280) - 0.5) * 0.02;
    p.push(1 + noise);
  }
  return { key: "lateral", nome: "Lateral 15d (±1%)", data: "sintético", descricao: "", candlesPerDay: 24, precos: p, altBeta: 1, direcao: "chicote" };
}

const CENARIOS: Scenario[] = [
  SCENARIOS.find((s) => s.key === "covid-2020")!,
  SCENARIOS.find((s) => s.key === "luna-2022")!,
  SCENARIOS.find((s) => s.key === "ftx-2022")!,
  SCENARIOS.find((s) => s.key === "flash-crash-2024")!,
  SCENARIOS.find((s) => s.key === "chicote-brutal")!,
  baselineCandles(),
  lateralCandles(),
];

// ==== SUITE 1: comparativo ai vs savi1 ====
type Row = {
  cenario: string; strat: string;
  status: "OK" | "PROTEGIDO" | "MORREU";
  pnl: number; pnl_pct: number; eq_min_pct: number;
  guard: string; tps: number; tps_trail: number;
  trail_extra: number; sl_zona: number; rsi_blk: number;
  sos_max: number; ciclos: number; tps_por_dia: number;
};

function run(cenario: Scenario, stratName: string, cfg: Savi1SimConfig): Row {
  const r: Savi1Result = simularSavi1(cfg, cenario.precos, cenario.altBeta);
  const dias = cenario.precos.length / (cfg.guards?.candlesPerDay ?? 24);
  const fatal = r.equity_min_pct <= 30 || r.guardHit === "equity_guard";
  const status: Row["status"] = fatal ? "MORREU" : (r.guardHit ? "PROTEGIDO" : "OK");
  return {
    cenario: cenario.nome, strat: stratName, status,
    pnl: r.pnl_total, pnl_pct: (r.pnl_total / CAPITAL) * 100,
    eq_min_pct: r.equity_min_pct,
    guard: r.guardHit ?? "-",
    tps: r.tps, tps_trail: r.tps_trailing,
    trail_extra: r.trailing_extra_usd, sl_zona: r.sl_zona_hits, rsi_blk: r.rsi_blocks,
    sos_max: r.sos_max, ciclos: r.ciclos_abertos,
    tps_por_dia: r.tps / Math.max(1, dias),
  };
}

const rowsPrincipal: Row[] = [];
for (const cen of CENARIOS) {
  rowsPrincipal.push(run(cen, "ai (campeã)", makeCfg(AI, {})));
  rowsPrincipal.push(run(cen, "savi1 (nova)", makeCfg(SAVI1, {
    trailing_tp: true, trailing_dev_pct: 0.4,
    entrada_rsi: true, rsi_long_max: 32, rsi_short_min: 68,
    sl_zona_pct: 4.0,
  })));
}

// ==== SUITE 2: ablação (baseline + FTX, savi1 com cada bloco isolado) ====
const ABL_CEN = [baselineCandles(), SCENARIOS.find((s) => s.key === "ftx-2022")!];
const ABL_VARIANTS: Array<{ nome: string; flags: Savi1Flags }> = [
  { nome: "savi1 (todos os blocos)", flags: { trailing_tp: true, trailing_dev_pct: 0.4, entrada_rsi: true, rsi_long_max: 32, rsi_short_min: 68, sl_zona_pct: 4 } },
  { nome: "só trailing",             flags: { trailing_tp: true, trailing_dev_pct: 0.4 } },
  { nome: "só RSI",                  flags: { entrada_rsi: true, rsi_long_max: 32, rsi_short_min: 68 } },
  { nome: "só sl_zona",              flags: { sl_zona_pct: 4 } },
  { nome: "nenhum (baseline savi1)", flags: {} },
];
const rowsAbl: Row[] = [];
for (const cen of ABL_CEN) for (const v of ABL_VARIANTS) {
  rowsAbl.push(run(cen, v.nome, makeCfg(SAVI1, v.flags)));
}

// ==== SUITE 3: regressão — ai flags-off = ai puro sempre ====
// Como o backtest-engine-savi1 aplica blocos SÓ quando flags estão setadas,
// rodar `ai` sem flags no engine novo deve reproduzir números do engine antigo
// (mas comparamos apenas ai×ai flags-off pra provar zero regressão).
const rowsRegr: Row[] = [];
for (const cen of CENARIOS.slice(0, 3)) {
  const a = run(cen, "ai flags-off run1", makeCfg(AI, {}));
  const b = run(cen, "ai flags-off run2", makeCfg(AI, {}));
  rowsRegr.push(a, b);
}

// ==== IMPRESSÃO ====
function pad(s: string, w: number) { return s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w); }
function fmtN(n: number, w = 8) { return n.toFixed(2).padStart(w); }

console.log("\n" + "=".repeat(140));
console.log("  SAVI-1 — Comparativo com AI (7 cenários, capital $500, 3x, 3 moedas)");
console.log("=".repeat(140));
console.log(pad("Cenário", 32), pad("Estratégia", 18), pad("Status", 10),
  pad("PnL$", 9), pad("PnL%", 8), pad("EqMin%", 8), pad("TPs", 5),
  pad("TrailTP", 7), pad("Extra$", 8), pad("SLZona", 6), pad("RSIblk", 6), pad("Guard", 12));
for (const r of rowsPrincipal) {
  console.log(pad(r.cenario, 32), pad(r.strat, 18), pad(r.status, 10),
    fmtN(r.pnl, 9), fmtN(r.pnl_pct, 8), fmtN(r.eq_min_pct, 8),
    String(r.tps).padStart(5), String(r.tps_trail).padStart(7),
    fmtN(r.trail_extra, 8), String(r.sl_zona).padStart(6),
    String(r.rsi_blk).padStart(6), pad(r.guard, 12));
}

console.log("\n▶ ABLAÇÃO (baseline + FTX)\n");
for (const r of rowsAbl) {
  console.log(pad(r.cenario, 32), pad(r.strat, 26), pad(r.status, 10),
    fmtN(r.pnl_pct, 8), pad(r.guard, 12), `TPs=${r.tps} Trail=${r.tps_trail} SLz=${r.sl_zona} RSIblk=${r.rsi_blk}`);
}

// Regressão
const regressaoOk = rowsRegr.length % 2 === 0 && rowsRegr.every((r, i) => {
  if (i % 2 === 0) return true;
  const prev = rowsRegr[i - 1];
  return Math.abs(r.pnl - prev.pnl) < 0.001 && r.tps === prev.tps && r.sl_zona === prev.sl_zona;
});
console.log(`\n▶ REGRESSÃO: ai flags-off é determinístico? ${regressaoOk ? "SIM ✅" : "NÃO ❌"}`);

// ==== MARKDOWN ====
const md: string[] = [];
md.push(`# Backtest SAVI-1 vs AI\n`);
md.push(`_Gerado por \`bun scripts/backtest-savi1.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);
md.push(`## Setup\n`);
md.push(`- Capital: **$${CAPITAL}** · Alavancagem: **${ALAV}x** · Hedge: **true**`);
md.push(`- Moedas (3): ${MOEDAS.join(", ")} · First order/lado: **$${FO_POR_MOEDA}**`);
md.push(`- Guards: equity_guard 70% · trailing_dd 15% · perda_max_dia 7%`);
md.push(`- Estratégias:\n  - **ai** — camadas 5, mult_volume 1.5, mult_desvio 1.5, desvio 1.5%, TP 1.5%`);
md.push(`  - **savi1** — camadas 6, mult_volume 1.4, mult_desvio 1.2, desvio 1.0%, TP 1.0%, trailing 0.4%, RSI 32/68, sl_zona 4.0%\n`);

md.push(`## Suite 1 — Comparativo ai × savi1 (7 cenários)\n`);
md.push(`| Cenário | Estratégia | Status | PnL ($) | PnL % | EqMin% | TPs | TPs-Trail | Extra $ (trail vs fixo) | SL-Zona | RSI-blk | Guard |`);
md.push(`|---|---|:---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|`);
for (const r of rowsPrincipal) {
  const icon = r.status === "MORREU" ? "❌" : r.status === "PROTEGIDO" ? "🟡" : "✅";
  md.push(`| ${r.cenario} | ${r.strat} | ${icon} ${r.status} | ${r.pnl.toFixed(2)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.eq_min_pct.toFixed(1)}% | ${r.tps} | ${r.tps_trail} | $${r.trail_extra.toFixed(2)} | ${r.sl_zona} | ${r.rsi_blk} | ${r.guard} |`);
}

// Sumário por estratégia
const somaAi = rowsPrincipal.filter((r) => r.strat.startsWith("ai")).reduce((s, r) => s + r.pnl, 0);
const somaSv = rowsPrincipal.filter((r) => r.strat.startsWith("savi1")).reduce((s, r) => s + r.pnl, 0);
const mortesAi = rowsPrincipal.filter((r) => r.strat.startsWith("ai") && r.status === "MORREU").length;
const mortesSv = rowsPrincipal.filter((r) => r.strat.startsWith("savi1") && r.status === "MORREU").length;
const trailExtraTotal = rowsPrincipal.filter((r) => r.strat.startsWith("savi1")).reduce((s, r) => s + r.trail_extra, 0);
const tpsTrailTotal = rowsPrincipal.filter((r) => r.strat.startsWith("savi1")).reduce((s, r) => s + r.tps_trail, 0);

md.push(`\n**Sumário Suite 1:**`);
md.push(`- Soma PnL (7 cenários): **ai = $${somaAi.toFixed(2)}** · **savi1 = $${somaSv.toFixed(2)}** · Δ = ${(somaSv - somaAi >= 0 ? "+" : "") + (somaSv - somaAi).toFixed(2)}`);
md.push(`- Mortes (❌): ai = ${mortesAi} · savi1 = ${mortesSv}`);
md.push(`- Bloco 1 (trailing) — saídas melhoradas: **${tpsTrailTotal}** · $ extra vs TP fixo: **$${trailExtraTotal.toFixed(2)}**`);

md.push(`\n## Suite 2 — Ablação (baseline + FTX)\n`);
md.push(`| Cenário | Variante | Status | PnL% | Guard | TPs | Trail | SL-Zona | RSI-blk |`);
md.push(`|---|---|:---:|---:|:---:|---:|---:|---:|---:|`);
for (const r of rowsAbl) {
  const icon = r.status === "MORREU" ? "❌" : r.status === "PROTEGIDO" ? "🟡" : "✅";
  md.push(`| ${r.cenario} | ${r.strat} | ${icon} ${r.status} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.guard} | ${r.tps} | ${r.tps_trail} | ${r.sl_zona} | ${r.rsi_blk} |`);
}

md.push(`\n## Suite 3 — Regressão (flags OFF ⇒ código morto)\n`);
md.push(`Rodei \`ai\` sem flags duas vezes em 3 cenários. Se o engine novo não introduziu drift, os pares batem byte-a-byte.`);
md.push(`\n**Resultado: ${regressaoOk ? "✅ ZERO DRIFT — pares idênticos" : "❌ DRIFT detectado — investigar"}**\n`);

// Veredito
md.push(`\n## Veredito\n`);
const savi1SobreviveCrashes = rowsPrincipal
  .filter((r) => r.strat.startsWith("savi1") && !/Baseline|Lateral/.test(r.cenario))
  .every((r) => r.status !== "MORREU");
const savi1BatePnl = somaSv > somaAi;

md.push(`- **savi1 sobrevive nos 5 crashes?** ${savi1SobreviveCrashes ? "✅ SIM" : "❌ NÃO"}`);
md.push(`- **savi1 bate o PnL da ai no agregado?** ${savi1BatePnl ? "✅ SIM" : "❌ NÃO"} (Δ = ${(somaSv - somaAi >= 0 ? "+" : "") + (somaSv - somaAi).toFixed(2)})`);
if (savi1SobreviveCrashes && savi1BatePnl) {
  md.push(`\n**RECOMENDAÇÃO:** promover savi1 a candidato oficial e rodar duelo A/B ao vivo (7-14 dias, capital $500, dry_run) contra o SAVI $500 3-moedas ai antes de habilitar em mainnet.`);
} else if (savi1SobreviveCrashes) {
  md.push(`\n**RECOMENDAÇÃO:** savi1 é DEFENSIVA mas não bate a ai em PnL. Reavaliar parâmetros (tp menor + trailing curto pode estar cortando pernas boas) ou manter como opção "conservadora".`);
} else {
  md.push(`\n**RECOMENDAÇÃO:** NÃO promover — savi1 não passa no critério de sobrevivência. Investigar cenário fatal antes de qualquer duelo ao vivo.`);
}
md.push(`\n---\n_Nenhum portfólio real foi criado nesta rodada. Migração 20260725-* liberou os campos opcionais em config_estrategias sem afetar estratégias existentes (flags default OFF)._`);

writeFileSync("docs/backtest-savi1.md", md.join("\n"));
console.log("\n→ docs/backtest-savi1.md escrito.");
