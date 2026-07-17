// Runner Rodada 3 — WDO (mini dólar) + BIT (BTC B3 com máscara de pregão).
// Uso: bun scripts/backtest-b3-v3.ts
//
// Reusa engine da Rodada 2 (backtest-engine-b3.ts) + fromHourly de b3-scenarios.
// Zero UI, zero produção — só script + docs/backtest-b3-report-v3.md.

import { writeFileSync } from "node:fs";
import { B3_SCENARIOS } from "../src/lib/b3-scenarios";
import { INSTRUMENTOS } from "../src/lib/instrumentos";
import { simularB3, type B3SimConfig, type B3Result, type B3Evento } from "../src/lib/backtest-engine-b3";

const CAPITAIS = [5000, 20000, 50000];
const AI = { max_so: 5, desvio_pct: 1.5, mult_desvio: 1.5, mult_volume: 1.5, tp_pct: 1.5 };
const STOP_LOSS_PCT = 6;
const FEE = 0.75;

function firstOrderPara(capital: number, instr: "WDO" | "BIT"): number {
  // BIT: margem por contrato R$2500 → primeira ordem precisa cobrir ao menos 1 contrato.
  const min = instr === "BIT" ? 2500 : 350;
  return Math.max(min, Math.round(capital * 0.025));
}

type Row = {
  cenario: string;
  candidato: "WDO" | "BIT-24/7" | "BIT-B3";
  capital: number;
  status: "OK" | "PROTEGIDO" | "MORREU";
  pnl_brl: number;
  pnl_pct: number;
  eq_min_pct: number;
  tps: number;
  stops: number;
  sos_max: number;
  longs: number;
  shorts: number;
  guard: string;
  gaps: number;
  gaps_pularam_so: number;
  perdas_gap_pct: number;
  meses: number;
  ciclos_mes: number;
  fantasma_dias: number; // maior stretch em dias sem TP nem stop com ciclo aberto
};

function contarMeses(candlesPerDay: number, totalCandles: number): number {
  const dias = totalCandles / Math.max(1, candlesPerDay);
  return Math.max(0.1, dias / 21);
}

// Maior número de dias consecutivos com ciclo aberto sem TP nem stop.
function maiorFantasmaEmDias(eventos: B3Evento[], candlesPerDay: number): number {
  let maxGap = 0;
  let lastOpen: number | null = null;
  for (const e of eventos) {
    if (e.tipo === "open") lastOpen = e.candle;
    else if ((e.tipo === "tp" || e.tipo === "stop" || e.tipo === "guard_close") && lastOpen !== null) {
      maxGap = Math.max(maxGap, e.candle - lastOpen);
      lastOpen = null;
    }
  }
  return maxGap / Math.max(1, candlesPerDay);
}

function run(cenarioKey: string, candidato: Row["candidato"], instrKey: "WDO" | "BIT", capital: number): Row {
  const cen = B3_SCENARIOS.find(s => s.key === cenarioKey)!;
  const instr = INSTRUMENTOS[instrKey];
  const first = firstOrderPara(capital, instrKey);
  const cfg: B3SimConfig = {
    capital_brl: capital,
    stop_loss_pct: STOP_LOSS_PCT,
    modo: AI,
    moeda: { instrumento: instr, first_order_brl: first },
    fee_por_contrato_round_trip: FEE,
    guards: {
      equity_guard_cut_loss_brl: capital * 0.70,
      trailing_dd_pct: 15,
      perda_maxima_dia_brl: capital * 0.07,
      candlesPerDay: cen.candlesPerDay,
    },
    side_selector: "sma168",
  };
  const res: B3Result = simularB3(cfg, cen.candles);
  const totalPerdas = res.perdas_via_gap_brl + res.perdas_intraday_brl;
  const fatal = res.guardHit === "equity_guard" || res.equityMinPct <= 30;
  const status: Row["status"] = fatal ? "MORREU" : (res.guardHit ? "PROTEGIDO" : "OK");
  const meses = contarMeses(cen.candlesPerDay, cen.candles.length);
  return {
    cenario: cen.nome,
    candidato,
    capital,
    status,
    pnl_brl: res.pnl_realizado_brl,
    pnl_pct: (res.pnl_realizado_brl / capital) * 100,
    eq_min_pct: res.equityMinPct,
    tps: res.tps,
    stops: res.stops,
    sos_max: res.sos_max,
    longs: res.ciclos_long,
    shorts: res.ciclos_short,
    guard: res.guardHit ?? "-",
    gaps: res.gaps_totais,
    gaps_pularam_so: res.gaps_que_pularam_so,
    perdas_gap_pct: totalPerdas > 0 ? (res.perdas_via_gap_brl / totalPerdas) * 100 : 0,
    meses,
    ciclos_mes: res.tps / meses,
    fantasma_dias: maiorFantasmaEmDias(res.eventos, cen.candlesPerDay),
  };
}

const WDO_KEYS = ["wdo-baseline-1h", "wdo-lateral-1h", "wdo-stress-1h"];
const BIT_247_KEYS: Array<[string, string]> = [
  ["bit-baseline-24-7", "BIT-24/7"],
  ["bit-crash-24-7", "BIT-24/7"],
];
const BIT_B3_KEYS: Array<[string, string]> = [
  ["bit-baseline-b3", "BIT-B3"],
  ["bit-crash-b3", "BIT-B3"],
];

const rows: Row[] = [];
for (const k of WDO_KEYS) for (const cap of CAPITAIS) rows.push(run(k, "WDO", "WDO", cap));
for (const [k, tag] of BIT_247_KEYS) for (const cap of CAPITAIS) rows.push(run(k, tag as Row["candidato"], "BIT", cap));
for (const [k, tag] of BIT_B3_KEYS) for (const cap of CAPITAIS) rows.push(run(k, tag as Row["candidato"], "BIT", cap));

// ==== impressão terminal ====
function pad(s: string, w: number) { return s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w); }
function fmtN(n: number, w = 8) { return n.toLocaleString("pt-BR", { maximumFractionDigits: 0 }).padStart(w); }

console.log("\n" + "=".repeat(160));
console.log("  MOTOR 3 — BACKTEST WDO + BIT — RODADA 3 (SMA168 long+short, 1h real)");
console.log("=".repeat(160));
console.log(pad("Cenário", 46), pad("Cand", 10), pad("Cap", 7), pad("St", 10), pad("PnL", 10), pad("PnL%", 7), pad("EqMin%", 7), pad("TPs", 5), pad("L/S", 8), pad("Ciclos/mês", 10), pad("Guard", 14), pad("Fantasma(d)", 12));
for (const r of rows) {
  console.log(
    pad(r.cenario, 46), pad(r.candidato, 10), fmtN(r.capital, 7), pad(r.status, 10),
    fmtN(Math.round(r.pnl_brl), 10),
    (r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(1).padStart(6),
    r.eq_min_pct.toFixed(1).padStart(6),
    fmtN(r.tps, 5),
    pad(`${r.longs}/${r.shorts}`, 8),
    r.ciclos_mes.toFixed(2).padStart(10),
    pad(r.guard, 14),
    r.fantasma_dias.toFixed(1).padStart(12),
  );
}

// ==== markdown ====
const md: string[] = [];
md.push(`# Backtest Motor 3 — Rodada 3 · WDO + BIT\n`);
md.push(`_Gerado por \`bun scripts/backtest-b3-v3.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);

md.push(`## Contexto\n`);
md.push(`Rodada 2 arquivou o WIN: em 96 runs no IBOV 1h real, ciclos completos (TPs) por mês foram ~0 no baseline e o "fantasma do ciclo aberto >30 dias" apareceu na maioria das runs. Rodada 3 investiga se WDO (mini dólar) ou BIT (BTC-B3 preso ao pregão) escapam do mesmo destino.\n`);
md.push(`Mesma engine da Rodada 2 (\`backtest-engine-b3.ts\`), mesmos guards (equity 70%, trailing 15%, perda diária 7%), SMA168 long+short, custo R$${FEE.toFixed(2)}/contrato round-trip.\n`);

md.push(`## Specs dos candidatos\n`);
md.push(`### WDO — Mini Dólar Futuro`);
md.push(`- Underlying: USD/BRL, cash-settled.`);
md.push(`- Tick: 0.5 pt · Valor por ponto: R$10 · Margem retail estimada: R$350/contrato.`);
md.push(`- Pregão: 9h–18h BR (12h–21h UTC).`);
md.push(`- Proxy de dados: Yahoo BRL=X 1h, filtrado às horas de sessão B3.`);
md.push(``);
md.push(`### BIT — Futuro de Bitcoin B3`);
md.push(`- Underlying: 0.1 BTC, liquidação em BRL via CME BRR × PTAX.`);
md.push(`- Tick: 5 pt · Valor por ponto (aprox.): R$0.51 (=0.1 BTC × ~R$5.10/USD) · Margem retail estimada: R$2.500/contrato.`);
md.push(`- Pregão: 9h–18h BR.`);
md.push(`- **Risco de execução independente do backtest**: liquidez historicamente baixa (centenas de contratos/dia em janelas normais; ordens grandes derretem o book). O backtest usa preço BTC-USD Yahoo 1h como proxy e assume fill perfeito — em produção o slippage é o assassino provável, não o grid.`);
md.push(`- Proxy: BTC-USD 1h Yahoo. Duas variantes: **24/7** (controle, executa toda hora) e **B3-masked** (só executa nas horas 12h–21h UTC; o resto vira gap na próxima abertura).\n`);

function tabela(titulo: string, filtro: (r: Row) => boolean) {
  md.push(`\n### ${titulo}\n`);
  md.push(`| Cenário | Cand | Capital | Status | PnL R$ | PnL% | EqMin% | TPs | L/S | Ciclos/mês | Guard | Fantasma (d) | Gaps | % perdas gap |`);
  md.push(`|---|:---:|---:|:---:|---:|---:|---:|---:|:---:|---:|---|---:|---:|---:|`);
  for (const r of rows.filter(filtro)) {
    const icon = r.status === "MORREU" ? "❌" : r.status === "PROTEGIDO" ? "🟡" : "✅";
    md.push(`| ${r.cenario} | ${r.candidato} | ${r.capital.toLocaleString("pt-BR")} | ${icon} ${r.status} | ${r.pnl_brl.toFixed(0)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(1)}% | ${r.eq_min_pct.toFixed(1)}% | ${r.tps} | ${r.longs}/${r.shorts} | ${r.ciclos_mes.toFixed(2)} | ${r.guard} | ${r.fantasma_dias.toFixed(1)} | ${r.gaps} | ${r.perdas_gap_pct.toFixed(0)}% |`);
  }
}

tabela("WDO — USDBRL 1h em horário B3", r => r.candidato === "WDO");
tabela("BIT 24/7 — controle (BTC executando toda hora)", r => r.candidato === "BIT-24/7");
tabela("BIT B3-masked — BTC preso ao pregão B3", r => r.candidato === "BIT-B3");

// ==== Delta BIT com/sem máscara ====
md.push(`\n## Delta BIT: 24/7 vs. B3-masked (mesmo choque, mesma janela)\n`);
md.push(`Isola o **custo de operar cripto em janela de bolsa**: se o delta for pequeno, BIT compete com o cripto 24/7; se for grande, o pregão fechado destrói a vantagem.\n`);
md.push(`| Cenário-pair | Capital | 24/7 PnL% | B3 PnL% | Δ (B3 − 24/7) pp | 24/7 TPs | B3 TPs | Δ TPs |`);
md.push(`|---|---:|---:|---:|---:|---:|---:|---:|`);
const pairs: Array<[string, string, string]> = [
  ["Baseline", "bit-baseline-24-7", "bit-baseline-b3"],
  ["Crash", "bit-crash-24-7", "bit-crash-b3"],
];
for (const [label, kA, kB] of pairs) {
  for (const cap of CAPITAIS) {
    const a = rows.find(r => r.cenario === B3_SCENARIOS.find(s => s.key === kA)?.nome && r.capital === cap);
    const b = rows.find(r => r.cenario === B3_SCENARIOS.find(s => s.key === kB)?.nome && r.capital === cap);
    if (a && b) md.push(`| ${label} | ${cap.toLocaleString("pt-BR")} | ${a.pnl_pct.toFixed(1)}% | ${b.pnl_pct.toFixed(1)}% | ${(b.pnl_pct - a.pnl_pct >= 0 ? "+" : "") + (b.pnl_pct - a.pnl_pct).toFixed(1)} | ${a.tps} | ${b.tps} | ${b.tps - a.tps} |`);
  }
}

// ==== Veredito ====
md.push(`\n## Veredito por candidato\n`);
function resumo(cand: Row["candidato"], somenteBaseline = false) {
  const cands = rows.filter(r => r.candidato === cand && (!somenteBaseline || /Baseline/i.test(r.cenario)));
  if (cands.length === 0) return { ciclosMes: 0, morreu: 0, protegido: 0, ok: 0, fantasmaMax: 0 };
  const ciclosMes = cands.reduce((a, r) => a + r.ciclos_mes, 0) / cands.length;
  const morreu = cands.filter(r => r.status === "MORREU").length;
  const protegido = cands.filter(r => r.status === "PROTEGIDO").length;
  const ok = cands.filter(r => r.status === "OK").length;
  const fantasmaMax = Math.max(...cands.map(r => r.fantasma_dias));
  return { ciclosMes, morreu, protegido, ok, fantasmaMax };
}
const wdoR = resumo("WDO");
const bit247 = resumo("BIT-24/7");
const bitB3 = resumo("BIT-B3");

md.push(`| Candidato | Ciclos/mês (média) | OK | Protegido | Morreu | Maior fantasma (d) |`);
md.push(`|---|---:|---:|---:|---:|---:|`);
md.push(`| WIN (Rodada 2, arquivado) | ~0.0 | poucos | maioria | 3 | >30 |`);
md.push(`| WDO | ${wdoR.ciclosMes.toFixed(2)} | ${wdoR.ok} | ${wdoR.protegido} | ${wdoR.morreu} | ${wdoR.fantasmaMax.toFixed(1)} |`);
md.push(`| BIT 24/7 (controle) | ${bit247.ciclosMes.toFixed(2)} | ${bit247.ok} | ${bit247.protegido} | ${bit247.morreu} | ${bit247.fantasmaMax.toFixed(1)} |`);
md.push(`| BIT B3-masked | ${bitB3.ciclosMes.toFixed(2)} | ${bitB3.ok} | ${bitB3.protegido} | ${bitB3.morreu} | ${bitB3.fantasmaMax.toFixed(1)} |`);

md.push(`\n### Recomendação\n`);
function rec(nome: string, ciclosMes: number, morreu: number, fantasma: number): string {
  if (morreu > 0 || fantasma > 30) return `**${nome}: ARQUIVAR** — ${morreu > 0 ? `morreu em ${morreu} run(s)` : `ciclo fantasma de ${fantasma.toFixed(0)}d`}. Grid não fecha ciclos em janela ${nome.includes("BIT-B3") ? "de bolsa fechada" : ""}.`;
  if (ciclosMes < 0.5) return `**${nome}: INVESTIGAR MAIS** — sobrevive mas cicla pouco (${ciclosMes.toFixed(2)}/mês). Precisa de grade mais agressiva ou TP menor antes de mainnet.`;
  if (ciclosMes >= 1 && morreu === 0) return `**${nome}: APROVAR pra Fase 2 (UI)** — ${ciclosMes.toFixed(2)} ciclos/mês, zero mortes.`;
  return `**${nome}: INVESTIGAR MAIS** — resultado misto, ${ciclosMes.toFixed(2)} ciclos/mês.`;
}
md.push(`- ${rec("WDO", wdoR.ciclosMes, wdoR.morreu, wdoR.fantasmaMax)}`);
md.push(`- ${rec("BIT 24/7 (controle, sem valor operacional real)", bit247.ciclosMes, bit247.morreu, bit247.fantasmaMax)}`);
md.push(`- ${rec("BIT B3-masked (o que importa)", bitB3.ciclosMes, bitB3.morreu, bitB3.fantasmaMax)}`);

md.push(`\n## Limitações que permanecem\n`);
md.push(`1. WDO usa USDBRL spot Yahoo — não é o WDO futuro real (diferença de basis + roll de contrato ignorada).`);
md.push(`2. BIT usa BTC-USD 1h como proxy — o contrato real cotiza em BRL com liquidação por índice CME BRR; basis e slippage não modelados.`);
md.push(`3. Liquidez do BIT não entra no backtest — em produção esse é o risco #1.`);
md.push(`4. SMA168 warm-up: primeiras 20 barras sempre long.`);
md.push(`5. Nenhum roll-over de contrato modelado (WDO/BIT rolam mensal/trimestral).`);

md.push(`\n---\n_Rodada 3 do Motor 3. Nenhuma linha de produção foi tocada. Decisão humana necessária antes de construir Fase 2 (UI)._`);

writeFileSync("docs/backtest-b3-report-v3.md", md.join("\n"));
console.log("\n→ docs/backtest-b3-report-v3.md escrito.");
