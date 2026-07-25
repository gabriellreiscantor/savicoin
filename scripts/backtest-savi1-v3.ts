// SAVI-1 v3 — Validação anti-overfitting reforçada + duelo trailing_dd 15%/25% nos crashes.
// Uso: bun scripts/backtest-savi1-v3.ts → docs/savi1-v3-validation.md
//
// v3 = v2 com mult_volume=0.9 e RSI 30/70. Resto igual (ATR spacing 0.8, trailing ATR 1.2,
// sl_zona 4.0, universo BTC/ETH/SOL, maker-first).
//
// Critérios de aprovação (TODOS obrigatórios):
//  (a) Mediana walk-forward positiva
//  (b) No máximo 1 bloco < -20%
//  (c) Bate `ai` na mediana E no hold-out
//  (d) Platô em mult_volume: {0.8, 0.9, 1.0} — todos decentes (nenhum < -20% no bloco B6)
//  (e) Crashes: nenhum cenário pior que -35% em NENHUMA das variantes trailing_dd

import { writeFileSync } from "node:fs";
import { simularSavi1Multi, type Savi1SimConfig, type Savi1Flags, type Savi1Result } from "../src/lib/backtest-engine-savi1";
import { SCENARIOS } from "../src/lib/backtest-scenarios";

const CAPITAL = 500;
const ALAV = 3;
const MOEDAS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const FO_POR_MOEDA = Math.floor((CAPITAL * 0.10) / MOEDAS.length * 100) / 100;

const TAKER_FEE = 0.00045;
const MAKER_FEE = 0.00015;
const SLIPPAGE = 0.00020;
const FUNDING_PER_8H = 0.0001;

const AI = { key: "ai", camadas: 5, mult_volume: 1.5, mult_desvio: 1.5, desvio_pct: 1.5, tp_pct: 1.5 };
const SAVI1_V2 = {
  key: "savi1-v2",
  camadas: 6, mult_volume: 1.1, mult_desvio: 1.15, desvio_pct: 1.0, tp_pct: 1.0,
  flags: {
    trailing_tp: true, trailing_dev_atr_mult: 1.2,
    entrada_rsi: true, rsi_long_max: 25, rsi_short_min: 75,
    sl_zona_pct: 4.0, desvio_atr_mult: 0.8,
  } as Savi1Flags,
};
const SAVI1_V3 = {
  key: "savi1-v3",
  camadas: 6, mult_volume: 0.9, mult_desvio: 1.15, desvio_pct: 1.0, tp_pct: 1.0,
  flags: {
    trailing_tp: true, trailing_dev_atr_mult: 1.2,
    entrada_rsi: true, rsi_long_max: 30, rsi_short_min: 70,
    sl_zona_pct: 4.0, desvio_atr_mult: 0.8,
  } as Savi1Flags,
};

type StratLike = { camadas: number; mult_volume: number; mult_desvio: number; desvio_pct: number; tp_pct: number };

function makeCfg(strat: StratLike, flags: Savi1Flags, trailing_dd_pct = 15): Savi1SimConfig {
  // UM portfólio com N moedas (capital/guards compartilhados, espelhando produção).
  return {
    capital_usd: CAPITAL, hedge_mode: true, stop_loss_pct: 6,
    modo: { max_so: strat.camadas - 1, desvio_pct: strat.desvio_pct, mult_desvio: strat.mult_desvio, mult_volume: strat.mult_volume, tp_pct: strat.tp_pct },
    moedas: MOEDAS.map((sym) => ({
      symbol: sym,
      first_order_long_usd: FO_POR_MOEDA,
      first_order_short_usd: FO_POR_MOEDA,
      alavancagem: ALAV, posicao: "long+short", dobrar_long: false, dobrar_short: false,
    })),
    guards: { equity_guard_cut_loss_usd: CAPITAL * 0.70, trailing_dd_pct, perda_maxima_dia_usd: CAPITAL * 0.07, candlesPerDay: 24 },
    savi1: flags,
  };
}


function aplicarCustos(r: Savi1Result, cfg: Savi1SimConfig): number {
  // Fricção AGREGADA sobre todas as moedas do portfólio (não por-moeda separado).
  const notionalPorCiclo = FO_POR_MOEDA * cfg.moedas[0].alavancagem;
  const ciclos = Math.max(1, r.ciclos_abertos);
  const custoTakerRoundtrip = ciclos * notionalPorCiclo * (TAKER_FEE + SLIPPAGE) * 2;
  const totalSOs = r.sos_max * ciclos;
  const custoMaker = totalSOs * notionalPorCiclo * (MAKER_FEE + SLIPPAGE / 2);
  const horasPorCiclo = r.candles / Math.max(1, ciclos);
  const custoFunding = ciclos * notionalPorCiclo * (horasPorCiclo / 8) * FUNDING_PER_8H;
  return r.pnl_total - (custoTakerRoundtrip + custoMaker + custoFunding);
}


type Kline = { t: number; c: number };
async function fetchKlines(symbol: string, fromMs: number, toMs: number): Promise<Kline[]> {
  const out: Kline[] = [];
  let cursor = fromMs;
  const step = 200 * 3600_000;
  while (cursor < toMs) {
    const end = Math.min(cursor + step, toMs);
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=60&start=${cursor}&end=${end}&limit=200`;
    const res = await fetch(url);
    const j: any = await res.json();
    const list: any[] = j?.result?.list ?? [];
    for (const k of list.reverse()) out.push({ t: Number(k[0]), c: Number(k[4]) });
    if (list.length === 0) break;
    cursor = end;
    await new Promise((r) => setTimeout(r, 50));
  }
  const map = new Map<number, number>();
  for (const k of out) map.set(k.t, k.c);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, c]) => ({ t, c }));
}

type Block = { key: string; range: string; start: number; end: number };
function makeBlocks(train_start: number, train_end: number, blocks: number): Block[] {
  const dur = (train_end - train_start) / blocks;
  const out: Block[] = [];
  for (let i = 0; i < blocks; i++) {
    const s = train_start + i * dur;
    const e = s + dur;
    out.push({ key: `B${i + 1}`, range: `${new Date(s).toISOString().slice(0, 10)}→${new Date(e).toISOString().slice(0, 10)}`, start: s, end: e });
  }
  return out;
}

type Row = { block: string; range: string; strat: string; pnl: number; pnl_pct: number; eq_min: number; dd: number; trades: number; sortino: number; sobreviveu: boolean; guard: string | null };

function runStratOnBlock(strat: StratLike, flags: Savi1Flags, precosPorMoeda: Record<string, number[]>, trailing_dd = 15) {
  // UMA simulação com N moedas dentro do mesmo portfólio (capital/guards compartilhados).
  const cfg = makeCfg(strat, flags, trailing_dd);
  const series: number[][] = [];
  let minLen = Infinity;
  for (const sym of MOEDAS) {
    const p = precosPorMoeda[sym];
    if (!p || p.length < 24) return { pnl_liq: 0, pnl_pct: 0, eq_min_pct: 100, sobreviveu: true, trades: 0, sortino: 0, drawdown_pct: 0, guard: null };
    series.push(p);
    if (p.length < minLen) minLen = p.length;
  }
  // Alinha comprimentos (mesmo grid t obrigatório no engine multi-série).
  const alinhado = series.map((s) => s.slice(0, minLen));
  const r = simularSavi1Multi(cfg, alinhado);
  const pnlLiq = aplicarCustos(r, cfg);
  const trades = r.tps + r.stops + r.sl_zona_hits;
  const ec = r.equity_curve;
  const dailyReturns: number[] = [];
  for (let i = 24; i < ec.length; i += 24) dailyReturns.push((ec[i] - ec[i - 24]) / ec[i - 24]);
  const meanR = dailyReturns.reduce((s, x) => s + x, 0) / Math.max(1, dailyReturns.length);
  const downside = dailyReturns.filter((x) => x < 0);
  const downStd = Math.sqrt(downside.reduce((s, x) => s + x * x, 0) / Math.max(1, downside.length));
  const sortino = downStd > 0 ? (meanR / downStd) * Math.sqrt(365) : 0;
  return {
    pnl_liq: pnlLiq, pnl_pct: (pnlLiq / CAPITAL) * 100,
    eq_min_pct: r.equity_min_pct, sobreviveu: !r.guardHit,
    trades, sortino, drawdown_pct: 100 - r.equity_min_pct,
    guard: r.guardHit as string | null,
  };
}

}

async function main() {
  console.log("→ baixando ~24 meses de klines 1h da Bybit (BTC/ETH/SOL)...");
  const now = Date.now();
  const MES = 30 * 24 * 3600_000;
  const TOTAL = 24 * MES, HOLDOUT = 6 * MES;
  const train_end = now - HOLDOUT, train_start = now - TOTAL;
  const holdout_start = train_end, holdout_end = now;

  const precosPorMoeda: Record<string, Kline[]> = {};
  for (const sym of MOEDAS) {
    console.log(`  ${sym}...`);
    precosPorMoeda[sym] = await fetchKlines(sym, train_start, holdout_end);
    console.log(`    ${precosPorMoeda[sym].length} velas`);
  }

  const sliceBlock = (block: Block) => {
    const out: Record<string, number[]> = {};
    for (const sym of MOEDAS) out[sym] = precosPorMoeda[sym].filter((k) => k.t >= block.start && k.t < block.end).map((k) => k.c);
    return out;
  };

  const blocks = makeBlocks(train_start, train_end, 6);
  const holdoutBlock: Block = { key: "HOLDOUT", range: `${new Date(holdout_start).toISOString().slice(0, 10)}→${new Date(holdout_end).toISOString().slice(0, 10)}`, start: holdout_start, end: holdout_end };

  // SUITE A — Walk-forward: ai, v2 (referência), v3
  const stratsToTest = [
    { key: "ai", strat: AI as StratLike, flags: {} as Savi1Flags },
    { key: "savi1-v2", strat: SAVI1_V2 as unknown as StratLike, flags: SAVI1_V2.flags },
    { key: "savi1-v3", strat: SAVI1_V3 as unknown as StratLike, flags: SAVI1_V3.flags },
  ];
  const walk: Row[] = [];
  for (const b of blocks) {
    const d = sliceBlock(b);
    for (const s of stratsToTest) {
      const r = runStratOnBlock(s.strat, s.flags, d);
      walk.push({ block: b.key, range: b.range, strat: s.key, pnl: r.pnl_liq, pnl_pct: r.pnl_pct, eq_min: r.eq_min_pct, dd: r.drawdown_pct, trades: r.trades, sortino: r.sortino, sobreviveu: r.sobreviveu, guard: r.guard });
    }
  }
  function estatDist(rows: Row[]) {
    const pnl = rows.map((r) => r.pnl_pct).sort((a, b) => a - b);
    const dd = rows.map((r) => r.dd).sort((a, b) => a - b);
    const tr = rows.map((r) => r.trades).slice().sort((a, b) => a - b);
    const median = (a: number[]) => a[Math.floor(a.length / 2)];
    return { min: pnl[0], median: median(pnl), max: pnl[pnl.length - 1], ddMax: dd[dd.length - 1], tradesMed: median(tr), sortinoMed: median(rows.map((r) => r.sortino).slice().sort((x, y) => x - y)), desastres: rows.filter((r) => r.pnl_pct < -20).length };
  }
  const distAi = estatDist(walk.filter((r) => r.strat === "ai"));
  const distV2 = estatDist(walk.filter((r) => r.strat === "savi1-v2"));
  const distV3 = estatDist(walk.filter((r) => r.strat === "savi1-v3"));

  // SUITE B — Platô mult_volume {0.8, 0.9, 1.0} no bloco B6
  const ultimoBloco = blocks[blocks.length - 1];
  const dadosPlateau = sliceBlock(ultimoBloco);
  type PlateauRow = { valor: number; pnl_pct: number; sortino: number; dd: number };
  const plateau: PlateauRow[] = [];
  for (const v of [0.8, 0.9, 1.0]) {
    const strat = { ...SAVI1_V3, mult_volume: v } as any;
    const r = runStratOnBlock(strat, SAVI1_V3.flags, dadosPlateau);
    plateau.push({ valor: v, pnl_pct: r.pnl_pct, sortino: r.sortino, dd: r.drawdown_pct });
  }

  // SUITE C — HOLD-OUT
  const dadosHold = sliceBlock(holdoutBlock);
  const holdRows: Row[] = [];
  for (const s of stratsToTest) {
    const r = runStratOnBlock(s.strat, s.flags, dadosHold);
    holdRows.push({ block: "HOLD-OUT", range: holdoutBlock.range, strat: s.key, pnl: r.pnl_liq, pnl_pct: r.pnl_pct, eq_min: r.eq_min_pct, dd: r.drawdown_pct, trades: r.trades, sortino: r.sortino, sobreviveu: r.sobreviveu, guard: r.guard });
  }

  // SUITE D — Crashes históricos com trailing_dd=15 vs 25
  type CrashRow = { cenario: string; trailing: number; pnl_pct: number; dd: number; sobreviveu: boolean; guard: string | null };
  const crashRows: CrashRow[] = [];
  const CRASH_KEYS = ["covid-2020", "china-ban-2021", "luna-2022", "ftx-2022", "flash-crash-2024"];
  const cenarios = SCENARIOS.filter((s) => CRASH_KEYS.includes(s.key));
  for (const cen of cenarios) {
    for (const trailing of [15, 25]) {
      // Replica a mesma série pra 3 "moedas" (com beta alt aplicado no simulador)
      const dados: Record<string, number[]> = {};
      for (let i = 0; i < MOEDAS.length; i++) {
        const sym = MOEDAS[i];
        // BTC = beta 1, ETH/SOL usam altBeta do cenário
        const beta = i === 0 ? 1.0 : cen.altBeta;
        dados[sym] = cen.precos.map((p) => 1 + (p - 1) * beta);
      }
      const r = runStratOnBlock(SAVI1_V3 as unknown as StratLike, SAVI1_V3.flags, dados, trailing);
      crashRows.push({ cenario: cen.nome, trailing, pnl_pct: r.pnl_pct, dd: r.drawdown_pct, sobreviveu: r.sobreviveu, guard: r.guard });
    }
  }

  // ============ MARKDOWN ============
  const md: string[] = [];
  md.push(`# SAVI-1 v3 — Validação anti-overfitting reforçada\n`);
  md.push(`_Gerado por \`bun scripts/backtest-savi1-v3.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);
  md.push(`## Setup`);
  md.push(`- Capital $${CAPITAL} · Alavancagem ${ALAV}x · Hedge=true`);
  md.push(`- Moedas: ${MOEDAS.join(", ")} · FO/moeda: $${FO_POR_MOEDA}`);
  md.push(`- **v3 diff vs v2:** mult_volume 1.1→**0.9** · RSI 25/75→**30/70** (resto igual: ATR 0.8, trailing ATR 1.2, sl_zona 4.0, universo majors, maker-first)`);
  md.push(`- Fricção: taker ${(TAKER_FEE * 100).toFixed(3)}% · maker ${(MAKER_FEE * 100).toFixed(3)}% · slippage ${(SLIPPAGE * 100).toFixed(3)}% · funding ${(FUNDING_PER_8H * 100).toFixed(3)}%/8h\n`);

  md.push(`## Suite A — Walk-forward (6 blocos de treino)\n`);
  md.push(`| Bloco | Range | Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |`);
  md.push(`|---|---|---|---:|---:|---:|---:|---:|---:|:---:|`);
  for (const r of walk) md.push(`| ${r.block} | ${r.range} | ${r.strat} | ${r.pnl.toFixed(2)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.eq_min.toFixed(1)}% | ${r.dd.toFixed(1)}% | ${r.trades} | ${r.sortino.toFixed(2)} | ${r.guard ?? "-"} |`);
  md.push(`\n**Distribuição (6 blocos):**\n`);
  md.push(`| Estratégia | PnL% mín | PnL% mediana | PnL% máx | DD% máx | Trades med | Sortino med | Blocos <-20% |`);
  md.push(`|---|---:|---:|---:|---:|---:|---:|---:|`);
  const line = (n: string, d: ReturnType<typeof estatDist>) =>
    `| ${n} | ${d.min.toFixed(2)}% | ${d.median.toFixed(2)}% | ${d.max.toFixed(2)}% | ${d.ddMax.toFixed(1)}% | ${d.tradesMed} | ${d.sortinoMed.toFixed(2)} | ${d.desastres} |`;
  md.push(line("ai", distAi));
  md.push(line("savi1-v2", distV2));
  md.push(line("savi1-v3", distV3));

  md.push(`\n## Suite B — Platô mult_volume (bloco ${ultimoBloco.key} · ${ultimoBloco.range})\n`);
  md.push(`| mult_volume | PnL % | DD % | Sortino |`);
  md.push(`|---:|---:|---:|---:|`);
  for (const r of plateau) md.push(`| ${r.valor} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.dd.toFixed(1)}% | ${r.sortino.toFixed(2)} |`);
  const plateauOk = plateau.every((p) => p.pnl_pct >= -20);
  md.push(`\n**Leitura:** platô válido se os 3 vizinhos (0.8/0.9/1.0) ficam acima de -20% no bloco. Resultado: ${plateauOk ? "✅ platô confirmado" : "❌ apenas o centro brilha — sorte estatística"}.\n`);

  md.push(`## Suite C — HOLD-OUT (últimos 6 meses · usado UMA vez)\n`);
  md.push(`Range: **${holdoutBlock.range}**\n`);
  md.push(`| Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |`);
  md.push(`|---|---:|---:|---:|---:|---:|---:|:---:|`);
  for (const r of holdRows) md.push(`| ${r.strat} | ${r.pnl.toFixed(2)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.eq_min.toFixed(1)}% | ${r.dd.toFixed(1)}% | ${r.trades} | ${r.sortino.toFixed(2)} | ${r.guard ?? "-"} |`);

  md.push(`\n## Suite D — Crashes históricos (v3 · trailing_dd 15% × 25%)\n`);
  md.push(`| Cenário | trailing_dd | PnL % | DD % | Sobreviveu | Guard |`);
  md.push(`|---|---:|---:|---:|:---:|:---:|`);
  for (const r of crashRows) md.push(`| ${r.cenario} | ${r.trailing}% | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.dd.toFixed(1)}% | ${r.sobreviveu ? "✅" : "❌"} | ${r.guard ?? "-"} |`);
  const pior15 = Math.min(...crashRows.filter((r) => r.trailing === 15).map((r) => r.pnl_pct));
  const pior25 = Math.min(...crashRows.filter((r) => r.trailing === 25).map((r) => r.pnl_pct));
  const trailing25Ok = pior25 >= -35;
  md.push(`\n**Pior caso:** trailing 15% = ${pior15.toFixed(2)}% · trailing 25% = ${pior25.toFixed(2)}%. Regra: se 25% piorar além de -35%, fica 15%. Resultado: **${trailing25Ok ? "trailing 25% aceitável" : "trailing 25% REPROVADO — manter 15%"}**.\n`);

  // Veredito
  const c_a = distV3.median > 0;
  const c_b = distV3.desastres <= 1;
  const v3Hold = holdRows.find((r) => r.strat === "savi1-v3")!;
  const aiHold = holdRows.find((r) => r.strat === "ai")!;
  const c_c = distV3.median > distAi.median && v3Hold.pnl_pct > aiHold.pnl_pct;
  const c_d = plateauOk;
  const c_e = pior15 >= -35;

  md.push(`## Veredito objetivo\n`);
  md.push(`- (a) Mediana walk-forward positiva? ${c_a ? "✅" : "❌"} (${distV3.median.toFixed(2)}%)`);
  md.push(`- (b) Máx 1 bloco < -20%? ${c_b ? "✅" : "❌"} (${distV3.desastres} blocos)`);
  md.push(`- (c) Bate a \`ai\` na MEDIANA E no hold-out? ${c_c ? "✅" : "❌"} (mediana v3 ${distV3.median.toFixed(2)}% × ai ${distAi.median.toFixed(2)}% · hold v3 ${v3Hold.pnl_pct.toFixed(2)}% × ai ${aiHold.pnl_pct.toFixed(2)}%)`);
  md.push(`- (d) Platô mult_volume {0.8, 0.9, 1.0}? ${c_d ? "✅" : "❌"}`);
  md.push(`- (e) Crashes ok (pior ≥ -35% com trailing 15%)? ${c_e ? "✅" : "❌"} (pior ${pior15.toFixed(2)}%)`);
  const aprovado = c_a && c_b && c_c && c_d && c_e;
  md.push(`\n**RECOMENDAÇÃO:** ${aprovado
    ? `✅ savi1-v3 APROVADA. Trailing recomendado: **${trailing25Ok ? "25%" : "15%"}**. Duelo A/B ao vivo em dry_run vs \`ai\` por 7–14 dias antes de qualquer promoção a mainnet.`
    : "❌ savi1-v3 REPROVADA em pelo menos um critério — manter `ai` como campeã e voltar à mesa de pesquisa."}`);
  md.push(`\n---\n_Custos aproximados; hold-out usado nesta rodada — considere queimado para futuras iterações._`);

  writeFileSync("docs/savi1-v3-validation.md", md.join("\n"));
  console.log("\n→ docs/savi1-v3-validation.md escrito.");
}

main().catch((e) => { console.error(e); process.exit(1); });
