// SAVI-1 v2 — Protocolo anti-overfitting.
// Uso: bun scripts/backtest-validation.ts
// Saída: docs/savi1-validation.md
//
// Protocolo:
//  1) Buscar ~24 meses de klines 1h da Bybit (BTC/ETH/SOL).
//  2) Separar os últimos 6 meses como HOLD-OUT (cofre).
//  3) Dividir os 18 meses restantes em 6 blocos de 3 meses (walk-forward).
//  4) Rodar savi1-v2, savi1-v1 e ai em cada bloco. Reportar distribuição.
//  5) Platô de parâmetros (±20% em 3 params) no bloco mais recente do treino.
//  6) Rodar config final no HOLD-OUT — UMA vez.
//  7) Custos: taker 0.045%, maker 0.015%, slippage 2bps, funding ~0.01%/8h.

import { writeFileSync } from "node:fs";
import { simularSavi1, type Savi1SimConfig, type Savi1Flags, type Savi1Result } from "../src/lib/backtest-engine-savi1";

const CAPITAL = 500;
const ALAV = 3;
const MOEDAS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const FO_POR_MOEDA = Math.floor((CAPITAL * 0.10) / MOEDAS.length * 100) / 100;

// Custos aproximados
const TAKER_FEE = 0.00045;     // 0.045%
const MAKER_FEE = 0.00015;     // 0.015%
const SLIPPAGE = 0.00020;      // 2 bps por preenchimento a mercado
const FUNDING_PER_8H = 0.0001; // ≈ 0.01% (aprox. viés long em majors)

// ============ estratégias ============
const AI = { key: "ai", camadas: 5, mult_volume: 1.5, mult_desvio: 1.5, desvio_pct: 1.5, tp_pct: 1.5 };
const SAVI1_V1 = {
  key: "savi1-v1",
  camadas: 6, mult_volume: 1.4, mult_desvio: 1.2, desvio_pct: 1.0, tp_pct: 1.0,
  flags: { trailing_tp: true, trailing_dev_pct: 0.4, entrada_rsi: true, rsi_long_max: 32, rsi_short_min: 68, sl_zona_pct: 4.0 } as Savi1Flags,
};
const SAVI1_V2 = {
  key: "savi1-v2",
  camadas: 6, mult_volume: 1.1, mult_desvio: 1.15, desvio_pct: 1.0, tp_pct: 1.0,
  flags: {
    trailing_tp: true, trailing_dev_atr_mult: 1.2,
    entrada_rsi: true, rsi_long_max: 25, rsi_short_min: 75,
    sl_zona_pct: 4.0,
    desvio_atr_mult: 0.8,
  } as Savi1Flags,
};

type StratLike = { camadas: number; mult_volume: number; mult_desvio: number; desvio_pct: number; tp_pct: number };

function makeCfg(strat: StratLike, flags: Savi1Flags, precos: number[]): Savi1SimConfig {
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
    moedas: [{
      symbol: "SIM",
      first_order_long_usd: FO_POR_MOEDA * MOEDAS.length, // 1 sim/moeda (rodamos por moeda)
      first_order_short_usd: FO_POR_MOEDA * MOEDAS.length,
      alavancagem: ALAV,
      posicao: "long+short",
      dobrar_long: false, dobrar_short: false,
    }],
    guards: {
      equity_guard_cut_loss_usd: CAPITAL * 0.70,
      trailing_dd_pct: 15,
      perda_maxima_dia_usd: CAPITAL * 0.07,
      candlesPerDay: 24,
    },
    savi1: flags,
  };
  void precos;
}

// ============ Custos: fricção aplicada ao PnL bruto ============
function aplicarCustos(r: Savi1Result, cfg: Savi1SimConfig): number {
  const notionalPorCiclo = FO_POR_MOEDA * MOEDAS.length * cfg.moedas[0].alavancagem;
  const ciclos = Math.max(1, r.ciclos_abertos);
  // taker no open + close = 2 fills a mercado + slippage
  const custoTakerRoundtrip = ciclos * notionalPorCiclo * (TAKER_FEE + SLIPPAGE) * 2;
  // safety orders: assume maker (post-only) + metade do slippage
  const totalSOs = r.sos_max * ciclos; // aproximação: usa pico como média (conservador)
  const custoMaker = totalSOs * notionalPorCiclo * (MAKER_FEE + SLIPPAGE / 2);
  // funding: notional médio × horas em posição × taxa/8h
  const horasPorCiclo = r.candles / Math.max(1, ciclos);
  const custoFunding = ciclos * notionalPorCiclo * (horasPorCiclo / 8) * FUNDING_PER_8H;
  return r.pnl_total - (custoTakerRoundtrip + custoMaker + custoFunding);
}

// ============ Bybit fetch (1h klines) ============
type Kline = { t: number; c: number };
async function fetchKlines(symbol: string, fromMs: number, toMs: number): Promise<Kline[]> {
  const out: Kline[] = [];
  let cursor = fromMs;
  const step = 200 * 3600_000; // 200 velas/req
  while (cursor < toMs) {
    const end = Math.min(cursor + step, toMs);
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=60&start=${cursor}&end=${end}&limit=200`;
    const res = await fetch(url);
    const j: any = await res.json();
    const list: any[] = j?.result?.list ?? [];
    // Bybit retorna DESC por padrão
    for (const k of list.reverse()) {
      out.push({ t: Number(k[0]), c: Number(k[4]) });
    }
    if (list.length === 0) break;
    cursor = end;
    await new Promise((r) => setTimeout(r, 50));
  }
  // dedup e sort
  const map = new Map<number, number>();
  for (const k of out) map.set(k.t, k.c);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, c]) => ({ t, c }));
}

// ============ Blocos ============
type Block = { key: string; range: string; start: number; end: number };
function makeBlocks(train_start: number, train_end: number, blocks: number): Block[] {
  const dur = (train_end - train_start) / blocks;
  const out: Block[] = [];
  for (let i = 0; i < blocks; i++) {
    const s = train_start + i * dur;
    const e = s + dur;
    out.push({
      key: `B${i + 1}`,
      range: `${new Date(s).toISOString().slice(0, 10)}→${new Date(e).toISOString().slice(0, 10)}`,
      start: s, end: e,
    });
  }
  return out;
}

// ============ Runner: soma resultados de 3 moedas ============
function runStratOnBlock(strat: StratLike, flags: Savi1Flags, precosPorMoeda: Record<string, number[]>): {
  pnl_liq: number; pnl_pct: number; eq_min_pct: number; sobreviveu: boolean; trades: number; sortino: number;
  drawdown_pct: number; guard: string | null;
} {
  const equity: number[] = [];
  let pnlAcum = 0;
  let trades = 0;
  let eqMin = 100;
  const dailyReturns: number[] = [];
  let guard: string | null = null;
  let sobreviveu = true;

  // Estrutura simples: roda cada moeda separadamente e agrega no equity_curve por vela
  const runs: Savi1Result[] = [];
  const cfgs: Savi1SimConfig[] = [];
  for (const sym of MOEDAS) {
    const p = precosPorMoeda[sym];
    if (!p || p.length < 24) continue;
    const cfg = makeCfg(strat, flags, p);
    const r = simularSavi1(cfg, p, 1);
    runs.push(r);
    cfgs.push(cfg);
    const pnlLiq = aplicarCustos(r, cfg);
    pnlAcum += pnlLiq;
    trades += r.tps + r.stops + r.sl_zona_hits;
    if (r.guardHit) { guard = r.guardHit; sobreviveu = false; }
    if (r.equity_min_pct < eqMin) eqMin = r.equity_min_pct;
  }

  // Sortino aproximado: pega equity curve da moeda 0 como proxy
  if (runs[0]) {
    const ec = runs[0].equity_curve;
    for (let i = 24; i < ec.length; i += 24) {
      const ret = (ec[i] - ec[i - 24]) / ec[i - 24];
      dailyReturns.push(ret);
    }
  }
  const meanR = dailyReturns.reduce((s, x) => s + x, 0) / Math.max(1, dailyReturns.length);
  const downside = dailyReturns.filter((r) => r < 0);
  const downStd = Math.sqrt(downside.reduce((s, x) => s + x * x, 0) / Math.max(1, downside.length));
  const sortino = downStd > 0 ? (meanR / downStd) * Math.sqrt(365) : 0;

  return {
    pnl_liq: pnlAcum,
    pnl_pct: (pnlAcum / CAPITAL) * 100,
    eq_min_pct: eqMin,
    sobreviveu,
    trades,
    sortino,
    drawdown_pct: 100 - eqMin,
    guard,
  };
  void equity;
}

// ============ MAIN ============
async function main() {
  console.log("→ baixando ~24 meses de klines 1h da Bybit (BTC/ETH/SOL)...");
  const now = Date.now();
  const MES = 30 * 24 * 3600_000;
  const TOTAL = 24 * MES; // 24 meses
  const HOLDOUT = 6 * MES; // últimos 6

  const train_end = now - HOLDOUT;
  const train_start = now - TOTAL;
  const holdout_start = train_end;
  const holdout_end = now;

  const precosPorMoeda: Record<string, Kline[]> = {};
  for (const sym of MOEDAS) {
    console.log(`  ${sym}...`);
    precosPorMoeda[sym] = await fetchKlines(sym, train_start, holdout_end);
    console.log(`    ${precosPorMoeda[sym].length} velas`);
  }

  const sliceBlock = (block: Block) => {
    const out: Record<string, number[]> = {};
    for (const sym of MOEDAS) {
      out[sym] = precosPorMoeda[sym].filter((k) => k.t >= block.start && k.t < block.end).map((k) => k.c);
    }
    return out;
  };

  const blocks = makeBlocks(train_start, train_end, 6);
  const holdoutBlock: Block = { key: "HOLDOUT", range: `${new Date(holdout_start).toISOString().slice(0, 10)}→${new Date(holdout_end).toISOString().slice(0, 10)}`, start: holdout_start, end: holdout_end };

  // ============ SUITE A: walk-forward nos 6 blocos ============
  type Row = { block: string; range: string; strat: string;
    pnl: number; pnl_pct: number; eq_min: number; dd: number;
    trades: number; sortino: number; sobreviveu: boolean; guard: string | null; };
  const walk: Row[] = [];

  const stratsToTest = [
    { key: "ai", strat: AI as StratLike, flags: {} as Savi1Flags },
    { key: "savi1-v1", strat: SAVI1_V1 as unknown as StratLike, flags: SAVI1_V1.flags },
    { key: "savi1-v2", strat: SAVI1_V2 as unknown as StratLike, flags: SAVI1_V2.flags },
  ];

  for (const b of blocks) {
    const dados = sliceBlock(b);
    for (const s of stratsToTest) {
      const r = runStratOnBlock(s.strat, s.flags, dados);
      walk.push({ block: b.key, range: b.range, strat: s.key,
        pnl: r.pnl_liq, pnl_pct: r.pnl_pct, eq_min: r.eq_min_pct, dd: r.drawdown_pct,
        trades: r.trades, sortino: r.sortino, sobreviveu: r.sobreviveu, guard: r.guard });
    }
  }

  // Distribuição por estratégia
  function estatDist(rows: Row[]) {
    const pnl = rows.map((r) => r.pnl_pct).sort((a, b) => a - b);
    const dd = rows.map((r) => r.dd).sort((a, b) => a - b);
    const tr = rows.map((r) => r.trades);
    const median = (a: number[]) => a[Math.floor(a.length / 2)];
    return { min: pnl[0], median: median(pnl), max: pnl[pnl.length - 1],
      ddMax: dd[dd.length - 1], tradesMed: median(tr.slice().sort((x, y) => x - y)),
      sortinoMed: median(rows.map((r) => r.sortino).slice().sort((x, y) => x - y)),
      desastres: rows.filter((r) => r.pnl_pct < -20).length };
  }
  const distAi = estatDist(walk.filter((r) => r.strat === "ai"));
  const distV1 = estatDist(walk.filter((r) => r.strat === "savi1-v1"));
  const distV2 = estatDist(walk.filter((r) => r.strat === "savi1-v2"));

  // ============ SUITE B: platô de parâmetros no bloco mais recente do treino ============
  const ultimoBloco = blocks[blocks.length - 1];
  const dadosPlateau = sliceBlock(ultimoBloco);
  type PlateauRow = { param: string; valor: number; pnl_pct: number; sortino: number };
  const plateau: PlateauRow[] = [];

  async function testVariant(paramName: string, mutate: (s: any, f: Savi1Flags) => void, valor: number) {
    const strat = { ...SAVI1_V2 } as any;
    const flags = { ...SAVI1_V2.flags };
    mutate(strat, flags);
    const r = runStratOnBlock(strat, flags, dadosPlateau);
    plateau.push({ param: paramName, valor, pnl_pct: r.pnl_pct, sortino: r.sortino });
  }

  // mult_volume: 0.9 · 1.1 · 1.3
  for (const v of [0.9, 1.1, 1.3]) await testVariant("mult_volume", (s) => { s.mult_volume = v; }, v);
  // desvio_atr_mult: 0.65 · 0.8 · 0.95
  for (const v of [0.65, 0.8, 0.95]) await testVariant("desvio_atr_mult", (_s, f) => { f.desvio_atr_mult = v; }, v);
  // trailing_dev_atr_mult: 1.0 · 1.2 · 1.4
  for (const v of [1.0, 1.2, 1.4]) await testVariant("trailing_dev_atr_mult", (_s, f) => { f.trailing_dev_atr_mult = v; }, v);

  // ============ SUITE C: HOLD-OUT (uma vez!) ============
  const dadosHold = sliceBlock(holdoutBlock);
  const holdRows: Row[] = [];
  for (const s of stratsToTest) {
    const r = runStratOnBlock(s.strat, s.flags, dadosHold);
    holdRows.push({ block: "HOLD-OUT", range: holdoutBlock.range, strat: s.key,
      pnl: r.pnl_liq, pnl_pct: r.pnl_pct, eq_min: r.eq_min_pct, dd: r.drawdown_pct,
      trades: r.trades, sortino: r.sortino, sobreviveu: r.sobreviveu, guard: r.guard });
  }

  // ============ MARKDOWN ============
  const md: string[] = [];
  md.push(`# SAVI-1 v2 — Validação anti-overfitting\n`);
  md.push(`_Gerado por \`bun scripts/backtest-validation.ts\` · ${new Date().toISOString().slice(0, 19)}Z_\n`);
  md.push(`## Setup`);
  md.push(`- Capital $${CAPITAL} · Alavancagem ${ALAV}x · Hedge=true`);
  md.push(`- Moedas: ${MOEDAS.join(", ")} (universo permitido do savi1-v2)`);
  md.push(`- FO/moeda: $${FO_POR_MOEDA}`);
  md.push(`- Fricção: taker ${(TAKER_FEE * 100).toFixed(3)}% · maker ${(MAKER_FEE * 100).toFixed(3)}% · slippage ${(SLIPPAGE * 100).toFixed(3)}% · funding ${(FUNDING_PER_8H * 100).toFixed(3)}%/8h`);
  md.push(`- Janelas: **6 blocos de 3 meses** (treino) + **6 meses hold-out** (cofre — usado UMA vez)\n`);

  md.push(`## Suite A — Walk-forward (6 blocos de treino)\n`);
  md.push(`| Bloco | Range | Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |`);
  md.push(`|---|---|---|---:|---:|---:|---:|---:|---:|:---:|`);
  for (const r of walk) {
    md.push(`| ${r.block} | ${r.range} | ${r.strat} | ${r.pnl.toFixed(2)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.eq_min.toFixed(1)}% | ${r.dd.toFixed(1)}% | ${r.trades} | ${r.sortino.toFixed(2)} | ${r.guard ?? "-"} |`);
  }
  md.push(`\n**Distribuição por estratégia (6 blocos):**\n`);
  md.push(`| Estratégia | PnL% mín | PnL% mediana | PnL% máx | DD% máx | Trades med | Sortino med | Blocos desastre (<-20%) |`);
  md.push(`|---|---:|---:|---:|---:|---:|---:|---:|`);
  const line = (name: string, d: ReturnType<typeof estatDist>) =>
    `| ${name} | ${d.min.toFixed(2)}% | ${d.median.toFixed(2)}% | ${d.max.toFixed(2)}% | ${d.ddMax.toFixed(1)}% | ${d.tradesMed} | ${d.sortinoMed.toFixed(2)} | ${d.desastres} |`;
  md.push(line("ai", distAi));
  md.push(line("savi1-v1", distV1));
  md.push(line("savi1-v2", distV2));

  md.push(`\n## Suite B — Platô de parâmetros (bloco ${ultimoBloco.key} · ${ultimoBloco.range})\n`);
  md.push(`| Parâmetro | Valor | PnL % | Sortino |`);
  md.push(`|---|---:|---:|---:|`);
  for (const r of plateau) md.push(`| ${r.param} | ${r.valor} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.sortino.toFixed(2)} |`);
  md.push(`\n**Leitura:** para cada param, o valor central (mult_volume 1.1, desvio_atr_mult 0.8, trailing_dev_atr_mult 1.2) só é aceito se os vizinhos ±20% performam próximo — se só o centro brilha, é sorte estatística.\n`);

  md.push(`## Suite C — HOLD-OUT (últimos 6 meses · usado UMA vez)\n`);
  md.push(`Range: **${holdoutBlock.range}**\n`);
  md.push(`| Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |`);
  md.push(`|---|---:|---:|---:|---:|---:|---:|:---:|`);
  for (const r of holdRows) md.push(`| ${r.strat} | ${r.pnl.toFixed(2)} | ${(r.pnl_pct >= 0 ? "+" : "") + r.pnl_pct.toFixed(2)}% | ${r.eq_min.toFixed(1)}% | ${r.dd.toFixed(1)}% | ${r.trades} | ${r.sortino.toFixed(2)} | ${r.guard ?? "-"} |`);

  // ============ VEREDITO ============
  const v2MedianaPositiva = distV2.median > 0;
  const v2SemDesastre = distV2.desastres === 0;
  const v2BateAiMediana = distV2.median > distAi.median;
  const v2Hold = holdRows.find((r) => r.strat === "savi1-v2")!;
  const aiHold = holdRows.find((r) => r.strat === "ai")!;
  const v2ConfirmaHold = v2Hold.pnl_pct > aiHold.pnl_pct && v2Hold.sobreviveu;

  md.push(`\n## Veredito objetivo\n`);
  md.push(`- **savi1-v2 tem mediana positiva no walk-forward?** ${v2MedianaPositiva ? "✅ SIM" : "❌ NÃO"} (mediana ${distV2.median.toFixed(2)}%)`);
  md.push(`- **savi1-v2 sem bloco desastre (<-20%)?** ${v2SemDesastre ? "✅ SIM" : "❌ NÃO"} (${distV2.desastres} blocos)`);
  md.push(`- **savi1-v2 bate a ai na MEDIANA dos blocos?** ${v2BateAiMediana ? "✅ SIM" : "❌ NÃO"} (v2 ${distV2.median.toFixed(2)}% × ai ${distAi.median.toFixed(2)}%)`);
  md.push(`- **savi1-v2 confirma no hold-out?** ${v2ConfirmaHold ? "✅ SIM" : "❌ NÃO"} (v2 ${v2Hold.pnl_pct.toFixed(2)}% × ai ${aiHold.pnl_pct.toFixed(2)}%)`);
  const aprovado = v2MedianaPositiva && v2SemDesastre && v2BateAiMediana && v2ConfirmaHold;
  md.push(`\n**RECOMENDAÇÃO:** ${aprovado
    ? "✅ savi1-v2 passa nos 4 critérios — pronta pra duelo A/B ao vivo em dry_run contra a `ai` (7–14 dias) antes de qualquer promoção a mainnet."
    : "❌ savi1-v2 NÃO passa em pelo menos um critério — manter `ai` como campeã. Revisitar parâmetros na tabela de platô e reconsiderar RSI 25/75 (pode estar bloqueando demais)."}`);
  md.push(`\n---\n_Custos aproximados; funding varia por moeda/lado; slippage assume ordens de tamanho pequeno vs book majors HL._`);

  writeFileSync("docs/savi1-validation.md", md.join("\n"));
  console.log("\n→ docs/savi1-validation.md escrito.");
}

main().catch((e) => { console.error(e); process.exit(1); });
