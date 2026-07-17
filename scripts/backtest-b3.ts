// Runner CLI do backtest Motor 3 — B3 (Fase 1, offline).
//
// Uso: bun scripts/backtest-b3.ts
//
// Cospe tabela no terminal e escreve docs/backtest-b3-report.md.
// Não toca em produção. Não roda automaticamente em build.
//
// Estratégia testada: "ai" com params equivalentes ao que a mesa cripto usa
// (5 SOs, desvio 1.5%, mult_desvio 1.5, mult_volume 1.5, tp 1.5%, sl 6%).
// Isso é o portão: se ela sobrevive em WIN em cenários de crash B3, Fase 2
// é liberada; se não, ficamos com o diagnóstico.

import { writeFileSync } from "node:fs";
import { B3_SCENARIOS } from "../src/lib/b3-scenarios";
import { INSTRUMENTOS } from "../src/lib/instrumentos";
import { simularB3, type B3SimConfig, type B3Result } from "../src/lib/backtest-engine-b3";

const CAPITAIS_BRL = [5000, 20000, 50000];

const ESTRATEGIA_AI = {
  max_so: 5,
  desvio_pct: 1.5,
  mult_desvio: 1.5,
  mult_volume: 1.5,
  tp_pct: 1.5,
};
const STOP_LOSS_PCT = 6;

// first_order_brl proporcional ao capital — usa a mesma lógica cripto (~2-3%)
function firstOrderPara(capital: number): number {
  return Math.max(250, Math.round(capital * 0.025)); // pelo menos 1 contrato WIN
}

type Row = {
  cenario: string;
  capital: number;
  first_order: number;
  contratos_first: number;
  status: "OK" | "PROTEGIDO" | "MORREU"; // OK=sem guard; PROTEGIDO=trailing_dd fechou lucro/pequena perda; MORREU=equity_guard ou <30%
  pnl_brl: number;
  pnl_pct: number;
  equity_min_pct: number;
  tps: number;
  stops: number;
  sos_max: number;
  guard: string;
  guard_at: number | null;
  gaps_totais: number;
  gaps_pularam_so: number;
  cb_candles: number;
  pct_perdas_via_gap: number;
  ganhos_gap: number;
  perdas_gap: number;
  ganhos_intra: number;
  perdas_intra: number;
};

function rowFromResult(cenario: string, capital: number, first_order: number, contratos_first: number, r: B3Result): Row {
  const totalPerdas = r.perdas_via_gap_brl + r.perdas_intraday_brl;
  const fatal = r.guardHit === "equity_guard" || r.equityMinPct <= 30;
  const status: Row["status"] = fatal ? "MORREU" : (r.guardHit ? "PROTEGIDO" : "OK");
  return {
    cenario,
    capital,
    first_order,
    contratos_first,
    status,
    pnl_brl: r.pnl_realizado_brl,
    pnl_pct: (r.pnl_realizado_brl / capital) * 100,
    equity_min_pct: r.equityMinPct,
    tps: r.tps,
    stops: r.stops,
    sos_max: r.sos_max,
    guard: r.guardHit ?? "-",
    guard_at: r.guardHitAtCandle,
    gaps_totais: r.gaps_totais,
    gaps_pularam_so: r.gaps_que_pularam_so,
    cb_candles: r.circuit_breaker_candles,
    pct_perdas_via_gap: totalPerdas > 0 ? (r.perdas_via_gap_brl / totalPerdas) * 100 : 0,
    ganhos_gap: r.ganhos_via_gap_brl,
    perdas_gap: r.perdas_via_gap_brl,
    ganhos_intra: r.ganhos_intraday_brl,
    perdas_intra: r.perdas_intraday_brl,
  };
}

const rows: Row[] = [];
const win = INSTRUMENTOS.WIN;

for (const cen of B3_SCENARIOS) {
  for (const cap of CAPITAIS_BRL) {
    const first = firstOrderPara(cap);
    const cfg: B3SimConfig = {
      capital_brl: cap,
      stop_loss_pct: STOP_LOSS_PCT,
      modo: ESTRATEGIA_AI,
      moeda: { instrumento: win, first_order_brl: first },
      fee_por_contrato_round_trip: 0.75,
      guards: {
        equity_guard_cut_loss_brl: cap * 0.70,
        trailing_dd_pct: 15,
        perda_maxima_dia_brl: cap * 0.07,
        candlesPerDay: cen.candlesPerDay,
      },
    };
    const r = simularB3(cfg, cen.candles);
    const contratosFirst = Math.max(1, Math.round(first / win.margem_por_lote_estimada));
    rows.push(rowFromResult(cen.nome, cap, first, contratosFirst, r));
  }
}

// ==== impressão terminal ====
function fmt(n: number, w = 8) {
  const s = n.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  return s.padStart(w);
}
function pad(s: string, w: number) { return s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w); }

console.log("");
console.log("=".repeat(140));
console.log("  MOTOR 3 — BACKTEST WIN (Estratégia ai · Fase 1 exploratória · dados: Yahoo ^BVSP + âncoras)");
console.log("=".repeat(140));
console.log(
  pad("Cenário", 42),
  pad("Capital", 8),
  pad("1ª ord", 7),
  pad("Status", 10),
  pad("PnL BRL", 10),
  pad("PnL %", 7),
  pad("Eq.Min%", 8),
  pad("TPs", 5),
  pad("Stops", 6),
  pad("SOmax", 6),
  pad("Guard", 14),
  pad("Gaps", 5),
  pad("Sk.SO", 6),
  pad("%perdaGap", 10),
);
console.log("-".repeat(140));
for (const r of rows) {
  console.log(
    pad(r.cenario, 42),
    fmt(r.capital, 8),
    fmt(r.first_order, 7),
    pad(r.status, 10),
    fmt(Math.round(r.pnl_brl), 10),
    (r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(1).padStart(6),
    r.equity_min_pct.toFixed(1).padStart(7),
    fmt(r.tps, 5),
    fmt(r.stops, 6),
    fmt(r.sos_max, 6),
    pad(r.guard, 14),
    fmt(r.gaps_totais, 5),
    fmt(r.gaps_pularam_so, 6),
    r.pct_perdas_via_gap.toFixed(0).padStart(9) + "%",
  );
}
console.log("=".repeat(140));

// ==== markdown ====
const md: string[] = [];
md.push(`# Backtest Motor 3 — B3 Mini Índice (Fase 1, exploratória)\n`);
md.push(`_Gerado por \`bun scripts/backtest-b3.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);
md.push(`## Setup\n`);
md.push(`- **Instrumento**: WIN (Mini Ibovespa) · valor por ponto R$0.20 · margem/contrato R$${win.margem_por_lote_estimada} · lote inteiro`);
md.push(`- **Estratégia**: \`ai\` (max_so=${ESTRATEGIA_AI.max_so}, desvio=${ESTRATEGIA_AI.desvio_pct}%, mult_desv=${ESTRATEGIA_AI.mult_desvio}, mult_vol=${ESTRATEGIA_AI.mult_volume}, tp=${ESTRATEGIA_AI.tp_pct}%)`);
md.push(`- **Stop loss**: ${STOP_LOSS_PCT}% · **Fees**: R$0.75/contrato round-trip · **Guards**: equity 70% · trailing 15% · perda-dia 7%`);
md.push(`- **Capitais**: R$${CAPITAIS_BRL.join(", R$")}`);
md.push(`- **Dados**: Yahoo Finance \`^BVSP\` diário (COVID mar/2020, eleições 2022, baseline 2024, lateral 60d) + 1 cenário sintético de circuit breakers.\n`);

md.push(`## Limitações honestas\n`);
md.push(`1. **Proxy é otimista**: ^BVSP (índice) não tem o gap de rolagem do futuro WIN, nem o spread de corretora. Resultado real tende a ser 5–15% pior.`);
md.push(`2. **Granularidade diária**: cada dia foi expandido em 6 candles determinísticos a partir do OHLC (path bull: O→L→H→C; bear: O→H→L→C). Wicks intra-hora reais são mais violentos.`);
md.push(`3. **Circuit breaker heurístico**: dias com queda ≥10% marcam os 2 últimos candles como não-fillable. Reproduz o congelamento mas suaviza o timing exato.`);
md.push(`4. **Sem funding, sem taxa de rolagem, sem custo de corretora premium**: só emolumentos B3 estimados.`);
md.push(`5. **One-way**: sem hedge long+short. Só long.\n`);

md.push(`## Tabela de sobrevivência\n`);
md.push(`_Status: **OK** = sem guard disparado · **PROTEGIDO** = trailing_dd fechou tudo (proteção funcionou; PnL final é o realizado até então) · **MORREU** = equity_guard 70% cortou ou equity caiu abaixo de 30% do capital._\n`);
md.push(`| Cenário | Capital | 1ª ordem | Contratos | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | SOmax | Guard | Gaps | Skipped SOs | % perdas via gap |`);
md.push(`|---|---:|---:|---:|:---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|`);
for (const r of rows) {
  const icon = r.status === "MORREU" ? "❌" : r.status === "PROTEGIDO" ? "🟡" : "✅";
  md.push(`| ${r.cenario} | ${r.capital.toLocaleString("pt-BR")} | ${r.first_order} | ${r.contratos_first} | ${icon} ${r.status} | ${r.pnl_brl.toFixed(0)} | ${r.pnl_pct.toFixed(1)}% | ${r.equity_min_pct.toFixed(1)}% | ${r.tps} | ${r.stops} | ${r.sos_max} | ${r.guard}${r.guard_at !== null ? " @" + r.guard_at : ""} | ${r.gaps_totais} | ${r.gaps_pularam_so} | ${r.pct_perdas_via_gap.toFixed(0)}% |`);
}

md.push(`\n## Autópsia dos gaps\n`);
md.push(`_A pergunta central: o gap de abertura da B3 mata o grid?_\n`);
md.push(`| Cenário | Capital | Ganhos intraday | Perdas intraday | Ganhos via gap | **Perdas via gap** | Gaps que pularam SO | CB candles |`);
md.push(`|---|---:|---:|---:|---:|---:|---:|---:|`);
for (const r of rows) {
  md.push(`| ${r.cenario} | ${r.capital} | +${r.ganhos_intra.toFixed(0)} | -${r.perdas_intra.toFixed(0)} | +${r.ganhos_gap.toFixed(0)} | **-${r.perdas_gap.toFixed(0)}** | ${r.gaps_pularam_so} | ${r.cb_candles} |`);
}

// ==== veredito automático ====
md.push(`\n## Veredito automático\n`);
const covid = rows.filter((r) => r.cenario.includes("COVID"));
const cb = rows.filter((r) => r.cenario.includes("Circuit Breaker"));
const baseline = rows.filter((r) => r.cenario.includes("Baseline") || r.cenario.includes("Lateral Calmo"));
const eleicoes = rows.filter((r) => r.cenario.includes("Eleições"));

const naoMorreuCovid = covid.every((r) => r.status !== "MORREU");
const naoMorreuCB = cb.every((r) => r.status !== "MORREU");
const rentBaseline = baseline.reduce((s, r) => s + r.pnl_pct, 0) / (baseline.length || 1);
const perdasGapMedio = rows.reduce((s, r) => s + r.pct_perdas_via_gap, 0) / rows.length;
const totalRuns = rows.length;
const runsProtegido = rows.filter((r) => r.status === "PROTEGIDO").length;
const runsMorreu = rows.filter((r) => r.status === "MORREU").length;

md.push(`- **COVID sobreviveu (não morreu)?** ${naoMorreuCovid ? "SIM em todos capitais" : "❌ MORREU em pelo menos 1 capital"} → ${covid.map((r) => `R$${r.capital}=${r.status} (${r.pnl_pct.toFixed(1)}%)`).join(" · ")}`);
md.push(`- **Circuit Breaker sintético (não morreu)?** ${naoMorreuCB ? "SIM" : "❌ MORREU"} → ${cb.map((r) => `R$${r.capital}=${r.status} (${r.pnl_pct.toFixed(1)}%)`).join(" · ")}`);
md.push(`- **Eleições 2022 (chicote)?** → ${eleicoes.map((r) => `R$${r.capital}=${r.status} ${r.pnl_pct.toFixed(1)}%`).join(" · ")}`);
md.push(`- **Rentabilidade baseline lateral 2024 (média)**: ${rentBaseline.toFixed(2)}%`);
md.push(`- **Perdas via gap (média geral)**: ${perdasGapMedio.toFixed(1)}% do total de perdas realizadas.`);
md.push(`- **Contagem de status**: ${totalRuns - runsProtegido - runsMorreu} OK / ${runsProtegido} PROTEGIDO / ${runsMorreu} MORREU (${totalRuns} runs).`);
md.push(``);
md.push(`### Diagnóstico\n`);
if (runsMorreu > 0) {
  md.push(`❌ **REPROVADO nos crashes** — ${runsMorreu} runs morreram (equity_guard 70% ou <30% do capital).`);
} else if (runsProtegido / totalRuns > 0.5) {
  md.push(`🟡 **PROTEGIDO na maioria** — ${runsProtegido}/${totalRuns} runs tripparam trailing_dd 15%. O guard fez o trabalho, mas o grid está muito propenso a paradas: sinal de que os parâmetros não casam com a volatilidade do IBOV. Antes de Fase 2:`);
  md.push(`  - grade mais rasa (max_so 3 em vez de ${ESTRATEGIA_AI.max_so})`);
  md.push(`  - first_order menor por camada (menos margem exposta em floating loss)`);
  md.push(`  - trailing_dd talvez mais folgado (25%) OU stop mais apertado (3–4%) — testar as duas variantes`);
  md.push(`  - filtro de tendência: não abrir depois de gap > −3%`);
} else if (rentBaseline < 0.5) {
  md.push(`⚠️ **SOBREVIVE mas rende pouco**: crashes ok, rentabilidade lateral fraca (${rentBaseline.toFixed(2)}%). IBOV pode não ter volatilidade intraday suficiente pro grid — talvez WDO (mini dólar) case melhor.`);
} else {
  md.push(`✅ **APROVADO pra Fase 2 exploratória**. Grid sobrevive aos crashes históricos e rende ${rentBaseline.toFixed(2)}% no ano-base de 2024. Reforçar guards antes de qualquer coisa em dinheiro real.`);
}
if (perdasGapMedio > 40) {
  md.push(`\n⚠️ **Gap é fator dominante** (${perdasGapMedio.toFixed(0)}% das perdas). Reduzir camadas ou reconhecer que WIN não é playground de grid clássico.`);
} else {
  md.push(`\n_Gaps respondem por ${perdasGapMedio.toFixed(0)}% das perdas. Não é o vilão dominante; o problema (quando há) é o floating loss intraday puxando trailing_dd._`);
}

md.push(`\n---\n_Este relatório é a Fase 1 do Motor 3. Fase 2 (UI) e Fase 3 (executor real) só depois do OK humano._`);

writeFileSync("docs/backtest-b3-report.md", md.join("\n"));
console.log("");
console.log("→ docs/backtest-b3-report.md escrito.");
