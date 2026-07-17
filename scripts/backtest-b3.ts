// Runner CLI Rodada 2 — Motor 3 B3.
//
// Uso: bun scripts/backtest-b3.ts
//
// Novidades vs Rodada 1:
// - Cenários com klines 1h REAIS do Yahoo (baseline-1h, lateral-1h)
// - side_selector "sma168" — LONG/SHORT decidido por preço vs SMA168 no open
// - Variantes: baseline_ai, ai_max_so3, trailing25, filter_gap_neg3
// - Custo bem discriminado (R$0.75/contrato round-trip: emolumentos + corretagem
//   flat típica de clear/rico/nu — pode virar 0.50 em corretora zero-fee ou 1.00
//   em premium, cobre a faixa que o usuário mencionou)
//
// Sem alterações de produção. Cospe stdout + docs/backtest-b3-report.md.

import { writeFileSync } from "node:fs";
import { B3_SCENARIOS } from "../src/lib/b3-scenarios";
import { INSTRUMENTOS } from "../src/lib/instrumentos";
import { simularB3, type B3SimConfig, type B3Result } from "../src/lib/backtest-engine-b3";

const CAPITAIS_BRL = [5000, 20000, 50000];

type ModoParams = { max_so: number; desvio_pct: number; mult_desvio: number; mult_volume: number; tp_pct: number };
const AI_BASE: ModoParams = { max_so: 5, desvio_pct: 1.5, mult_desvio: 1.5, mult_volume: 1.5, tp_pct: 1.5 };
const AI_MAX_SO3: ModoParams = { ...AI_BASE, max_so: 3 };
const STOP_LOSS_PCT = 6;

type Variante = {
  key: string;
  nome: string;
  modo: ModoParams;
  side_selector: "long_only" | "sma168";
  skip_open_if_gap_pct?: number;
  trailing_dd_pct?: number;
};

const VARIANTES: Variante[] = [
  { key: "baseline",     nome: "baseline (R1)",                      modo: AI_BASE,    side_selector: "long_only" },
  { key: "sma168",       nome: "SMA168 long+short",                  modo: AI_BASE,    side_selector: "sma168" },
  { key: "sma168_so3",   nome: "SMA168 + max_so=3",                  modo: AI_MAX_SO3, side_selector: "sma168" },
  { key: "sma168_tr25",  nome: "SMA168 + trailing_dd=25%",           modo: AI_BASE,    side_selector: "sma168", trailing_dd_pct: 25 },
  { key: "sma168_gap3",  nome: "SMA168 + filtro gap ≤ −3%",          modo: AI_BASE,    side_selector: "sma168", skip_open_if_gap_pct: -3 },
];

const WIN = INSTRUMENTOS.WIN;
const FEE = 0.75;

function firstOrderPara(capital: number): number {
  return Math.max(250, Math.round(capital * 0.025));
}

type Row = {
  cenario: string; variante: string; capital: number;
  status: "OK" | "PROTEGIDO" | "MORREU";
  pnl_brl: number; pnl_pct: number; eq_min_pct: number;
  tps: number; stops: number; sos_max: number;
  longs: number; shorts: number;
  guard: string; guard_at: number | null;
  gaps: number; gaps_pularam_so: number; cb: number;
  skipped_gap: number;
  pct_perdas_gap: number;
};

function runOne(cenarioKey: string, variante: Variante, capital: number): Row {
  const cen = B3_SCENARIOS.find(s => s.key === cenarioKey)!;
  const first = firstOrderPara(capital);
  const cfg: B3SimConfig = {
    capital_brl: capital,
    stop_loss_pct: STOP_LOSS_PCT,
    modo: variante.modo,
    moeda: { instrumento: WIN, first_order_brl: first },
    fee_por_contrato_round_trip: FEE,
    guards: {
      equity_guard_cut_loss_brl: capital * 0.70,
      trailing_dd_pct: variante.trailing_dd_pct ?? 15,
      perda_maxima_dia_brl: capital * 0.07,
      candlesPerDay: cen.candlesPerDay,
    },
    side_selector: variante.side_selector,
    skip_open_if_gap_pct: variante.skip_open_if_gap_pct,
  };
  const res: B3Result = simularB3(cfg, cen.candles);
  const totalPerdas = res.perdas_via_gap_brl + res.perdas_intraday_brl;
  const fatal = res.guardHit === "equity_guard" || res.equityMinPct <= 30;
  const status: Row["status"] = fatal ? "MORREU" : (res.guardHit ? "PROTEGIDO" : "OK");
  return {
    cenario: cen.nome, variante: variante.nome, capital, status,
    pnl_brl: res.pnl_realizado_brl,
    pnl_pct: (res.pnl_realizado_brl / capital) * 100,
    eq_min_pct: res.equityMinPct,
    tps: res.tps, stops: res.stops, sos_max: res.sos_max,
    longs: res.ciclos_long, shorts: res.ciclos_short,
    guard: res.guardHit ?? "-", guard_at: res.guardHitAtCandle,
    gaps: res.gaps_totais, gaps_pularam_so: res.gaps_que_pularam_so, cb: res.circuit_breaker_candles,
    skipped_gap: res.aberturas_skipadas_gap,
    pct_perdas_gap: totalPerdas > 0 ? (res.perdas_via_gap_brl / totalPerdas) * 100 : 0,
  };
}

// ==== Bloco 1: variante SMA168 em TODOS cenários (crash + baseline diário + 1h real) ====
// Comparação direta contra o baseline R1 (long_only, expandido) só onde o cenário existe em ambas as versões.
const CRASH_KEYS = ["cb-sintetico", "covid-ibov-2020", "eleicoes-ibov-2022"];
const DIA_KEYS   = ["baseline-ibov-diario", "lateral-ibov-diario"];
const H1_KEYS    = ["baseline-ibov-1h", "lateral-ibov-1h"];

const rowsCrash: Row[] = [];
for (const k of CRASH_KEYS) for (const cap of CAPITAIS_BRL) {
  rowsCrash.push(runOne(k, VARIANTES[0], cap)); // R1 baseline
  rowsCrash.push(runOne(k, VARIANTES[1], cap)); // SMA168
}
const rowsDia: Row[] = [];
for (const k of DIA_KEYS) for (const cap of CAPITAIS_BRL) {
  rowsDia.push(runOne(k, VARIANTES[0], cap));
  rowsDia.push(runOne(k, VARIANTES[1], cap));
}
const rows1h: Row[] = [];
for (const k of H1_KEYS) for (const cap of CAPITAIS_BRL) {
  rows1h.push(runOne(k, VARIANTES[0], cap)); // long-only pra medir side-effect
  rows1h.push(runOne(k, VARIANTES[1], cap)); // SMA168
}

// ==== Bloco 2: matriz de variantes só no baseline 1h + lateral 1h (as combinações valem no dado real) ====
const rowsMatriz: Row[] = [];
for (const k of H1_KEYS) for (const v of VARIANTES) for (const cap of CAPITAIS_BRL) {
  rowsMatriz.push(runOne(k, v, cap));
}

// ==== impressão terminal (resumo) ====
function pad(s: string, w: number) { return s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w); }
function fmtN(n: number, w = 8) { return n.toLocaleString("pt-BR", { maximumFractionDigits: 0 }).padStart(w); }

console.log("\n" + "=".repeat(160));
console.log("  MOTOR 3 — BACKTEST WIN — RODADA 2 (1h real + SMA168 long+short + variantes)");
console.log("=".repeat(160));

function printBloco(titulo: string, rows: Row[]) {
  console.log("\n▶ " + titulo);
  console.log(pad("Cenário", 42), pad("Variante", 26), pad("Capital", 8), pad("Status", 10),
    pad("PnL", 10), pad("PnL%", 8), pad("Eq.Min%", 8),
    pad("TPs", 5), pad("Stops", 6), pad("L/S", 8), pad("Guard", 14));
  for (const r of rows) {
    console.log(
      pad(r.cenario, 42), pad(r.variante, 26), fmtN(r.capital, 8), pad(r.status, 10),
      fmtN(Math.round(r.pnl_brl), 10),
      (r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(1).padStart(7),
      r.eq_min_pct.toFixed(1).padStart(7),
      fmtN(r.tps, 5), fmtN(r.stops, 6),
      pad(`${r.longs}/${r.shorts}`, 8), pad(r.guard, 14));
  }
}
printBloco("Crashes (long-only R1  vs  SMA168)", rowsCrash);
printBloco("Baseline + Lateral em DIÁRIO expandido (long-only R1  vs  SMA168)", rowsDia);
printBloco("Baseline + Lateral em 1h REAL (long-only  vs  SMA168)", rows1h);
printBloco("Matriz de variantes em 1h REAL", rowsMatriz);

// ==== markdown v2 ====
const md: string[] = [];
md.push(`# Backtest Motor 3 — B3 Mini Índice (Rodada 2)\n`);
md.push(`_Gerado por \`bun scripts/backtest-b3.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);

md.push(`## Diferenças-chave vs Rodada 1\n`);
md.push(`1. **Klines 1h REAIS do Yahoo** (~260 pregões baseline, 60 pregões lateral). Os cenários antigos (diário-expandido) foram mantidos como controle.`);
md.push(`2. **LONG + SHORT** via seletor SMA168 (preço acima da média das últimas ~168 barras → long; abaixo → short).`);
md.push(`3. **Variantes**: baseline R1, SMA168, SMA168+max_so=3, SMA168+trailing_dd=25%, SMA168+filtro gap ≤ −3%.`);
md.push(`4. **Custos**: R$${FEE.toFixed(2)}/contrato round-trip (corretagem flat típica + emolumentos B3). Faixa realista para WIN retail.`);
md.push(`5. **SMA168 warm-up**: primeiros 20 candles sempre long (amostra insuficiente).\n`);

md.push(`## Limitações que permanecem\n`);
md.push(`1. Yahoo 1h ^BVSP ainda é ÍNDICE, não futuro WIN — não capta gap de rolagem, spread de corretora, nem chicote de leilão.`);
md.push(`2. Circuit breaker no 1h heurístico: hora com low ≤ −10% do fechamento do dia anterior vira freeze.`);
md.push(`3. Cenários antigos (COVID/eleições/circuit-breaker sintético) continuam em granularidade diária expandida — Yahoo não fornece 1h além de ~730 dias.`);
md.push(`4. Um único cenário — sem cross-validation.\n`);

function mdTabela(titulo: string, rows: Row[]) {
  md.push(`\n### ${titulo}\n`);
  md.push(`| Cenário | Variante | Capital | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | Long/Short | Guard | Gaps skip SO | Abertura pulada gap |`);
  md.push(`|---|---|---:|:---:|---:|---:|---:|---:|---:|:---:|---|---:|---:|`);
  for (const r of rows) {
    const icon = r.status === "MORREU" ? "❌" : r.status === "PROTEGIDO" ? "🟡" : "✅";
    md.push(`| ${r.cenario} | ${r.variante} | ${r.capital.toLocaleString("pt-BR")} | ${icon} ${r.status} | ${r.pnl_brl.toFixed(0)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(1)}% | ${r.eq_min_pct.toFixed(1)}% | ${r.tps} | ${r.stops} | ${r.longs}/${r.shorts} | ${r.guard}${r.guard_at !== null ? " @" + r.guard_at : ""} | ${r.gaps_pularam_so} | ${r.skipped_gap} |`);
  }
}

mdTabela("Crashes: long-only R1 vs SMA168", rowsCrash);
mdTabela("Baseline + Lateral em DIÁRIO expandido (long-only vs SMA168)", rowsDia);
mdTabela("Baseline + Lateral em 1h REAL (long-only vs SMA168)", rows1h);
mdTabela("Matriz de variantes em 1h REAL (5 variantes × 2 cenários × 3 capitais = 30 runs)", rowsMatriz);

// ==== Seção "lateral: artefato ou real?" ====
md.push(`\n## Lateral: artefato de granularidade ou real?\n`);
md.push(`Esta é a hipótese central da Rodada 2: o prejuízo do "lateral 60d" na R1 vem do dado (6 candles/dia deterministicos apagam wicks) ou é característica do grid?\n`);
md.push(`Comparação direta, mesma variante (SMA168 long+short):\n`);
md.push(`| Cenário | Capital | Diário expandido | 1h real | Δ (real − diário) |`);
md.push(`|---|---:|---:|---:|---:|`);
function findRow(source: Row[], nomePart: string, cap: number, variantePart: string) {
  return source.find(r => r.cenario.includes(nomePart) && r.capital === cap && r.variante.includes(variantePart));
}
const pares: Array<[string, string, string]> = [
  ["Baseline 1 ano", "Baseline 1 ano — 2024 (diário)", "Baseline 1 ano — 1h real"],
  ["Lateral 60d",    "Lateral Calmo — 60 pregões (diário)", "Lateral Calmo — 60 pregões 1h real"],
];
for (const [label, diaNome, h1Nome] of pares) {
  for (const cap of CAPITAIS_BRL) {
    const rd = rowsDia.find(r => r.cenario === diaNome && r.capital === cap && r.variante.includes("SMA168"));
    const rh = rows1h.find(r => r.cenario === h1Nome && r.capital === cap && r.variante.includes("SMA168"));
    if (rd && rh) {
      const delta = rh.pnl_pct - rd.pnl_pct;
      md.push(`| ${label} | ${cap.toLocaleString("pt-BR")} | ${rd.pnl_pct.toFixed(1)}% | ${rh.pnl_pct.toFixed(1)}% | ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pp |`);
    }
  }
}

const laterais1h = rows1h.filter(r => r.cenario.includes("1h real") && r.variante.includes("SMA168"));
const lateraisDia = rowsDia.filter(r => r.variante.includes("SMA168"));
const media1h = laterais1h.reduce((s, r) => s + r.pnl_pct, 0) / (laterais1h.length || 1);
const mediaDia = lateraisDia.reduce((s, r) => s + r.pnl_pct, 0) / (lateraisDia.length || 1);
md.push(`\n**Média SMA168 diário**: ${mediaDia.toFixed(2)}% · **Média SMA168 1h real**: ${media1h.toFixed(2)}%`);
if (media1h > mediaDia + 2) {
  md.push(`\n**Veredito**: hipótese CONFIRMADA — granularidade 1h real muda o sinal em ${(media1h - mediaDia).toFixed(1)}pp. O engine explorava wicks que a expansão diária apagava.`);
} else if (Math.abs(media1h - mediaDia) < 2) {
  md.push(`\n**Veredito**: hipótese REFUTADA — diferença < 2pp entre granularidades. O prejuízo no lateral é característica do grid contra IBOV, não artefato do dado.`);
} else {
  md.push(`\n**Veredito**: diferença ${(media1h - mediaDia).toFixed(1)}pp — moderada. Granularidade influi mas não explica o sinal sozinha.`);
}

// ==== Melhor variante 1h ====
md.push(`\n## Melhor variante no 1h real (top por capital)\n`);
md.push(`| Capital | Cenário | Melhor variante | PnL % | Status |`);
md.push(`|---:|---|---|---:|:---:|`);
for (const k of H1_KEYS) for (const cap of CAPITAIS_BRL) {
  const cands = rowsMatriz.filter(r => r.cenario === B3_SCENARIOS.find(s => s.key === k)!.nome && r.capital === cap);
  const best = cands.reduce((a, b) => (b.pnl_pct > a.pnl_pct ? b : a));
  const icon = best.status === "MORREU" ? "❌" : best.status === "PROTEGIDO" ? "🟡" : "✅";
  md.push(`| ${cap.toLocaleString("pt-BR")} | ${best.cenario} | ${best.variante} | ${(best.pnl_pct >= 0 ? "+" : "") + best.pnl_pct.toFixed(1)}% | ${icon} ${best.status} |`);
}

// ==== Veredito global ====
md.push(`\n## Veredito global\n`);
const todos = [...rowsCrash, ...rows1h];
const morreu = todos.filter(r => r.status === "MORREU").length;
const protegido = todos.filter(r => r.status === "PROTEGIDO").length;
const ok = todos.filter(r => r.status === "OK").length;
md.push(`- **Contagem status (crashes + 1h real)**: ${ok} OK · ${protegido} PROTEGIDO · ${morreu} MORREU (${todos.length} runs).`);
const crashesSma = rowsCrash.filter(r => r.variante.includes("SMA168"));
const sobreviveCrash = crashesSma.every(r => r.status !== "MORREU");
md.push(`- **SMA168 nos crashes**: ${sobreviveCrash ? "sobreviveu em todos" : "morreu em algum"} → ${crashesSma.map(r => `${r.cenario.slice(0, 12)} R$${r.capital}=${r.pnl_pct.toFixed(1)}%`).join(" · ")}`);
md.push(`- **Custos**: R$${FEE}/contrato round-trip aplicado em toda run. Sensibilidade não testada — se corretora cobra R$1.50 (típica premium), rentabilidade cai proporcionalmente ao nº de ciclos.`);

md.push(`\n---\n_Rodada 2 do Motor 3. Próximo passo depende de UM humano decidir: (a) granularidade 1h real bastou pra decidir? (b) rodar em WDO (mini dólar)? (c) parar aqui e não construir Fase 2 (UI)? Recomendação padrão do agente: NÃO construir Fase 2 até o veredito do lateral fechar POSITIVO em pelo menos uma variante._`);

writeFileSync("docs/backtest-b3-report.md", md.join("\n"));
console.log("\n→ docs/backtest-b3-report.md (v2) escrito.");
