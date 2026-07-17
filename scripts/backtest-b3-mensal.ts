// Quebra mensal dos resultados já existentes (WIN baseline-1h SMA168 + WDO baseline-1h).
// Reusa engine da Rodada 2/3; sem novos cenários, sem novas variantes.
// Saída: docs/backtest-b3-mensal.md.

import { writeFileSync } from "node:fs";
import { B3_SCENARIOS } from "../src/lib/b3-scenarios";
import { INSTRUMENTOS } from "../src/lib/instrumentos";
import { simularB3, type B3SimConfig } from "../src/lib/backtest-engine-b3";

const CAPITAL = 20000;
const AI = { max_so: 5, desvio_pct: 1.5, mult_desvio: 1.5, mult_volume: 1.5, tp_pct: 1.5 };

type Run = { label: string; instrumento: "WIN" | "WDO"; scenarioKey: string; side_selector: "long_only" | "sma168" };

const RUNS: Run[] = [
  { label: "WIN · baseline 1h · SMA168 long+short", instrumento: "WIN", scenarioKey: "baseline-ibov-1h", side_selector: "sma168" },
  { label: "WDO · baseline 1h · long-only",          instrumento: "WDO", scenarioKey: "wdo-baseline-1h",   side_selector: "long_only" },
];

function monthKey(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function dayKey(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

type MonthAgg = {
  month: string;
  pnl: number;
  tps: number;
  stops: number;
  opens: number;
  sos: number;
  diasComCicloPreso: number;
  diasNoMes: number;
};

const md: string[] = [];
md.push(`# Backtest B3 — Quebra Mensal (WIN + WDO)\n`);
md.push(`_Gerado por \`bun scripts/backtest-b3-mensal.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);
md.push(`Base: resultados existentes da Rodada 2 (WIN) e Rodada 3 (WDO), capital R$${CAPITAL.toLocaleString("pt-BR")}, modo ai (max_so=5, desvio 1.5, mult 1.5, tp 1.5%), custo R$0.75/contrato round-trip. Janela: dado 1h real do Yahoo (^BVSP e USDBRL) — cobre aprox. jul/2025 → jul/2026.\n`);
md.push(`> "Dias com ciclo preso" = pregões do mês em que havia posição aberta e nenhum TP/stop/guard fechou nesse dia.\n`);

for (const run of RUNS) {
  const cen = B3_SCENARIOS.find(s => s.key === run.scenarioKey)!;
  const instr = INSTRUMENTOS[run.instrumento];
  const first = Math.max(250, Math.round(CAPITAL * 0.025));
  const cfg: B3SimConfig = {
    capital_brl: CAPITAL,
    stop_loss_pct: 6,
    modo: AI,
    moeda: { instrumento: instr, first_order_brl: first },
    fee_por_contrato_round_trip: 0.75,
    guards: {
      equity_guard_cut_loss_brl: CAPITAL * 0.70,
      trailing_dd_pct: 15,
      perda_maxima_dia_brl: CAPITAL * 0.07,
      candlesPerDay: cen.candlesPerDay,
    },
    side_selector: run.side_selector,
  };
  const res = simularB3(cfg, cen.candles);

  // Determinar dias-pregão por mês (via timestamps do cenário)
  const daysByMonth = new Map<string, Set<string>>();
  for (const c of cen.candles) {
    const m = monthKey(c.timestamp);
    const d = dayKey(c.timestamp);
    if (!daysByMonth.has(m)) daysByMonth.set(m, new Set());
    daysByMonth.get(m)!.add(d);
  }

  // Dias com evento de fechamento (tp/stop/guard_close)
  const closingDaysByMonth = new Map<string, Set<string>>();
  const aggs = new Map<string, MonthAgg>();
  for (const m of daysByMonth.keys()) {
    aggs.set(m, {
      month: m, pnl: 0, tps: 0, stops: 0, opens: 0, sos: 0,
      diasComCicloPreso: 0, diasNoMes: daysByMonth.get(m)!.size,
    });
    closingDaysByMonth.set(m, new Set());
  }

  // Dias com ciclo ativo (walk pelos candles, rastreia open/close)
  const activeDaysByMonth = new Map<string, Set<string>>();
  for (const m of daysByMonth.keys()) activeDaysByMonth.set(m, new Set());

  // eventos ordenados por candle
  const ev = [...res.eventos].sort((a, b) => a.candle - b.candle);
  let active = false;
  let evIdx = 0;
  for (let i = 0; i < cen.candles.length; i++) {
    // aplica eventos do candle i
    while (evIdx < ev.length && ev[evIdx].candle === i) {
      const e = ev[evIdx];
      const m = monthKey(cen.candles[i].timestamp);
      const d = dayKey(cen.candles[i].timestamp);
      const a = aggs.get(m)!;
      if (e.tipo === "open") { active = true; a.opens += 1; }
      else if (e.tipo === "so") { a.sos += 1; }
      else if (e.tipo === "tp") { active = false; a.tps += 1; a.pnl += e.pnl ?? 0; closingDaysByMonth.get(m)!.add(d); }
      else if (e.tipo === "stop") { active = false; a.stops += 1; a.pnl += e.pnl ?? 0; closingDaysByMonth.get(m)!.add(d); }
      else if (e.tipo === "guard_close") { active = false; a.pnl += e.pnl ?? 0; closingDaysByMonth.get(m)!.add(d); }
      evIdx++;
    }
    if (active) {
      const m = monthKey(cen.candles[i].timestamp);
      const d = dayKey(cen.candles[i].timestamp);
      activeDaysByMonth.get(m)!.add(d);
    }
  }

  // ciclo preso = dias ativos que não tiveram fechamento
  for (const [m, active] of activeDaysByMonth) {
    const closed = closingDaysByMonth.get(m)!;
    let stuck = 0;
    for (const d of active) if (!closed.has(d)) stuck += 1;
    aggs.get(m)!.diasComCicloPreso = stuck;
  }

  const months = [...aggs.keys()].sort();
  md.push(`\n## ${run.label}\n`);
  md.push(`Cenário: **${cen.nome}** · ${cen.candles.length} candles · TPs totais: ${res.tps} · Stops: ${res.stops} · Guard: ${res.guardHit ?? "—"} · Eq.min: ${res.equityMinPct.toFixed(1)}% · PnL total: R$${res.pnl_realizado_brl.toFixed(0)} (${(res.pnl_realizado_brl / CAPITAL * 100).toFixed(2)}%)\n`);
  md.push(`| Mês | PnL R$ | PnL % (do capital) | TPs | Stops | Opens | SOs | Dias c/ ciclo preso | Pregões no mês |`);
  md.push(`|---|---:|---:|---:|---:|---:|---:|---:|---:|`);
  for (const m of months) {
    const a = aggs.get(m)!;
    const pct = (a.pnl / CAPITAL) * 100;
    md.push(`| ${m} | ${a.pnl.toFixed(0)} | ${(pct >= 0 ? "+" : "") + pct.toFixed(2)}% | ${a.tps} | ${a.stops} | ${a.opens} | ${a.sos} | ${a.diasComCicloPreso} | ${a.diasNoMes} |`);
  }

  // resumo texto
  const totalTps = months.reduce((s, m) => s + aggs.get(m)!.tps, 0);
  const totalStuck = months.reduce((s, m) => s + aggs.get(m)!.diasComCicloPreso, 0);
  const totalPregões = months.reduce((s, m) => s + aggs.get(m)!.diasNoMes, 0);
  const pctStuck = totalPregões > 0 ? (totalStuck / totalPregões) * 100 : 0;
  md.push(`\n**Resumo**: ${months.length} meses · ${totalTps} TPs · ${totalStuck}/${totalPregões} pregões com ciclo preso (${pctStuck.toFixed(1)}%).\n`);
}

md.push(`\n---\n`);
md.push(`_Sem novos backtests: só recorte mensal dos eventos já emitidos pelo engine v2/v3. Métricas herdadas dos relatórios anteriores em docs/backtest-b3-report.md e docs/backtest-b3-report-v3.md._`);

writeFileSync("docs/backtest-b3-mensal.md", md.join("\n"));
console.log("→ docs/backtest-b3-mensal.md escrito.");
