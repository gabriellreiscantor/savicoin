// Motor de backtest B3 — CÓPIA adaptada de backtest-engine.ts, isolada.
//
// Diferenças vitais em relação ao engine cripto:
//
// 1. SIZE DISCRETO: cada camada da grade vira contratos inteiros via
//    sizeParaMercado(). O mult_volume=1.5 vira aproximação por inteiros
//    (1→2→3→5→7→10 em vez de 1→1.5→2.25...).
//
// 2. PnL EM PONTOS × BRL/ponto × CONTRATOS: sem "usdSize × movePct × leverage".
//    Leverage é implícita na razão notional/margem do contrato.
//
// 3. GAP DE ABERTURA: quando uma barra é isDayOpen, o preço PULA. Ordens
//    intermediárias (SOs) que "deveriam" ter fillado no meio do salto NÃO
//    fillam. Só TP/stop cross de fato, e o fill sai NO OPEN (pior/melhor
//    caso, dependendo da direção). Todo PnL realizado num candle isDayOpen
//    é tagueado como "gap" pra autópsia.
//
// 4. CIRCUIT BREAKER: candles com circuitBreaker=true FREEZE — nenhuma
//    ordem executa, nenhum ciclo abre, nenhum guard trippa mid-freeze
//    (guard só reavalia quando o pregão volta).
//
// 5. FEES POR CONTRATO: subtrai fee_por_contrato × contratos ao fechar
//    cada ciclo (corretagem+taxas B3 round-trip).
//
// 6. AUTÓPSIA DOS GAPS: cada evento tp/stop tem `viaGap: boolean`. No
//    resultado, `perdas_via_gap` / `perdas_intraday` decidem o veredito.
//
// Sem funding, sem hedge (B3 mini-índice é one-way na maioria das corretoras
// e simplifica o exploratório).

import type { Instrumento } from "./instrumentos";
import { sizeParaMercado } from "./sizing";
import type { IntradayCandle } from "./b3-scenarios";

export type B3SimConfig = {
  capital_brl: number;
  stop_loss_pct: number;
  modo: {
    max_so: number;
    desvio_pct: number;
    mult_desvio: number;
    mult_volume: number;
    tp_pct: number;
  };
  moeda: {
    instrumento: Instrumento;
    first_order_brl: number;
  };
  fee_por_contrato_round_trip: number;
  guards?: {
    equity_guard_cut_loss_brl?: number;
    trailing_dd_pct?: number;
    perda_maxima_dia_brl?: number;
    candlesPerDay?: number;
  };
  // Rodada 2:
  side_selector?: "long_only" | "sma168"; // sma168 = decide LONG/SHORT no open pelo preço vs SMA168.
  skip_open_if_gap_pct?: number; // ex: -3 → não abre novo ciclo em barra com gap <= -3%.
};

type Side = "long" | "short";

type CicloState = {
  ativo: boolean;
  side: Side;
  precoOpen: number;
  contratosTotais: number;
  precoMedio: number;
  soUsadas: number;
  contratosPorCamada: number[];
};

export type B3Evento = {
  candle: number;
  tipo: "open" | "so" | "tp" | "stop" | "guard_close";
  side?: Side;
  preco: number;
  contratos?: number;
  pnl?: number;
  viaGap?: boolean;
  gapPct?: number;
  motivoGuard?: "equity_guard" | "trailing_dd";
};

export type B3Result = {
  simbolo: string;
  pnl_realizado_brl: number;
  pnl_via_gap_brl: number;
  pnl_intraday_brl: number;
  perdas_via_gap_brl: number;
  perdas_intraday_brl: number;
  ganhos_via_gap_brl: number;
  ganhos_intraday_brl: number;
  gaps_totais: number;
  gaps_que_pularam_so: number;
  circuit_breaker_candles: number;
  tps: number;
  stops: number;
  sos_max: number;
  guards_pausas_dia: number;
  ciclos_long: number;
  ciclos_short: number;
  aberturas_skipadas_gap: number;
  eventos: B3Evento[];
  equityCurve: number[];
  sobreviveu: boolean;
  killSwitchTripped: boolean;
  guardHit: null | "equity_guard" | "trailing_dd";
  guardHitAtCandle: number | null;
  equityMinBrl: number;
  equityMinPct: number;
};

function novoCiclo(): CicloState {
  return {
    ativo: false,
    side: "long",
    precoOpen: 0,
    contratosTotais: 0,
    precoMedio: 0,
    soUsadas: 0,
    contratosPorCamada: [],
  };
}

function abrirFirst(c: CicloState, side: Side, preco: number, contratos: number) {
  c.ativo = true;
  c.side = side;
  c.precoOpen = preco;
  c.contratosTotais = contratos;
  c.precoMedio = preco;
  c.soUsadas = 0;
  c.contratosPorCamada = [contratos];
}

function aplicarSO(c: CicloState, preco: number, contratos: number) {
  const total = c.contratosTotais + contratos;
  c.precoMedio = (c.contratosTotais * c.precoMedio + contratos * preco) / total;
  c.contratosTotais = total;
  c.soUsadas += 1;
  c.contratosPorCamada.push(contratos);
}

function distanciaCumulativaSO(cfg: B3SimConfig, i: number): number {
  const { desvio_pct, mult_desvio } = cfg.modo;
  let acc = 0;
  for (let k = 0; k < i; k++) acc += desvio_pct * Math.pow(mult_desvio, k);
  return acc;
}

export function simularB3(cfg: B3SimConfig, candles: IntradayCandle[]): B3Result {
  const instr = cfg.moeda.instrumento;
  const vpt = instr.valor_por_ponto;
  const fee = cfg.fee_por_contrato_round_trip;
  const sideSelector = cfg.side_selector ?? "long_only";
  const skipGapPct = cfg.skip_open_if_gap_pct; // ex: -3 → não abrir em gap <= -3%

  const ciclo = novoCiclo();
  const r: B3Result = {
    simbolo: instr.symbol,
    pnl_realizado_brl: 0,
    pnl_via_gap_brl: 0,
    pnl_intraday_brl: 0,
    perdas_via_gap_brl: 0,
    perdas_intraday_brl: 0,
    ganhos_via_gap_brl: 0,
    ganhos_intraday_brl: 0,
    gaps_totais: 0,
    gaps_que_pularam_so: 0,
    circuit_breaker_candles: 0,
    tps: 0,
    stops: 0,
    sos_max: 0,
    guards_pausas_dia: 0,
    ciclos_long: 0,
    ciclos_short: 0,
    aberturas_skipadas_gap: 0,
    eventos: [],
    equityCurve: [],
    sobreviveu: true,
    killSwitchTripped: false,
    guardHit: null,
    guardHitAtCandle: null,
    equityMinBrl: cfg.capital_brl,
    equityMinPct: 100,
  };

  const tpFrac = cfg.modo.tp_pct / 100;
  const stopFrac = cfg.stop_loss_pct / 100;

  const equityGuardCut = cfg.guards?.equity_guard_cut_loss_brl ?? cfg.capital_brl * 0.70;
  const trailPct = cfg.guards?.trailing_dd_pct ?? 15;
  const perdaMaxDia = cfg.guards?.perda_maxima_dia_brl ?? cfg.capital_brl * 0.07;
  const candlesPerDay = Math.max(1, cfg.guards?.candlesPerDay ?? 6);
  const SMA_WINDOW = 168; // ~1 semana em barras horárias, ~28 dias em 6-por-dia

  let killSwitch = false;
  let peakEquity = cfg.capital_brl;
  let diaAtual = 0;
  let perdaDoDia = 0;
  let pauseUntilCandle = -1;

  function pickSide(idx: number, precoAtual: number): Side {
    if (sideSelector === "long_only") return "long";
    // SMA168: se preço atual > SMA168 → LONG, senão SHORT
    const start = Math.max(0, idx - SMA_WINDOW);
    let sum = 0;
    let n = 0;
    for (let k = start; k < idx; k++) { sum += candles[k].price; n += 1; }
    if (n < 20) return "long"; // amostra insuficiente
    const sma = sum / n;
    return precoAtual > sma ? "long" : "short";
  }

  function tentarAbrir(t: number, preco: number, isGap: boolean, gapPct: number) {
    if (killSwitch || t < pauseUntilCandle) return;
    if (skipGapPct !== undefined && isGap && gapPct * 100 <= skipGapPct) {
      r.aberturas_skipadas_gap += 1;
      return;
    }
    const s = sizeParaMercado(cfg.moeda.first_order_brl, instr, preco);
    if (s.contratos <= 0) return;
    const side = pickSide(t, preco);
    abrirFirst(ciclo, side, preco, s.contratos);
    if (side === "long") r.ciclos_long += 1; else r.ciclos_short += 1;
    r.eventos.push({ candle: t, tipo: "open", side, preco, contratos: s.contratos });
  }

  // First-order — abre no candle 0 sem filtro de gap (não há gap contra o "prev")
  const firstSize = sizeParaMercado(cfg.moeda.first_order_brl, instr, candles[0].price);
  if (firstSize.contratos > 0) {
    const side0 = pickSide(0, candles[0].price);
    abrirFirst(ciclo, side0, candles[0].price, firstSize.contratos);
    if (side0 === "long") r.ciclos_long += 1; else r.ciclos_short += 1;
    r.eventos.push({ candle: 0, tipo: "open", side: side0, preco: candles[0].price, contratos: firstSize.contratos });
  }

  const registrarPnl = (pnl: number, viaGap: boolean, gapPct = 0) => {
    r.pnl_realizado_brl += pnl;
    if (viaGap) {
      r.pnl_via_gap_brl += pnl;
      if (pnl >= 0) r.ganhos_via_gap_brl += pnl; else r.perdas_via_gap_brl += -pnl;
    } else {
      r.pnl_intraday_brl += pnl;
      if (pnl >= 0) r.ganhos_intraday_brl += pnl; else r.perdas_intraday_brl += -pnl;
    }
    void gapPct;
  };

  const fecharTudo = (t: number, precoAtual: number, motivo: "equity_guard" | "trailing_dd") => {
    if (ciclo.ativo) {
      const dir = ciclo.side === "long" ? 1 : -1;
      const pontos = dir * (precoAtual - ciclo.precoMedio);
      const feesTotal = ciclo.contratosTotais * fee;
      const pnl = ciclo.contratosTotais * pontos * vpt - feesTotal;
      registrarPnl(pnl, false);
      r.eventos.push({ candle: t, tipo: "guard_close", side: ciclo.side, preco: precoAtual, contratos: ciclo.contratosTotais, pnl, motivoGuard: motivo });
      ciclo.ativo = false;
    }
    killSwitch = true;
    r.killSwitchTripped = true;
    r.guardHit = motivo;
    r.guardHitAtCandle = t;
  };

  for (let t = 1; t < candles.length; t++) {
    const candle = candles[t];
    const p = candle.price;

    const novoDia = Math.floor(t / candlesPerDay);
    if (novoDia !== diaAtual) {
      diaAtual = novoDia;
      perdaDoDia = 0;
    }

    if (candle.circuitBreaker) {
      r.circuit_breaker_candles += 1;
      const dir = ciclo.side === "long" ? 1 : -1;
      const flut = ciclo.ativo
        ? ciclo.contratosTotais * dir * (p - ciclo.precoMedio) * vpt
        : 0;
      r.equityCurve.push(cfg.capital_brl + r.pnl_realizado_brl + flut);
      continue;
    }

    const isGapCandle = candle.isDayOpen && candle.gapFromPrev !== 0;
    if (isGapCandle && ciclo.ativo) {
      r.gaps_totais += 1;
      const dir = ciclo.side === "long" ? 1 : -1;
      const adverseMove = dir * (ciclo.precoOpen - p) / ciclo.precoOpen;
      const proxSO = ciclo.soUsadas + 1;
      if (proxSO <= cfg.modo.max_so && adverseMove * 100 >= distanciaCumulativaSO(cfg, proxSO)) {
        r.gaps_que_pularam_so += 1;
      }
    }

    if (ciclo.ativo) {
      const dir = ciclo.side === "long" ? 1 : -1;
      const movePct = dir * (p - ciclo.precoMedio) / ciclo.precoMedio;
      if (movePct >= tpFrac) {
        const pontos = tpFrac * ciclo.precoMedio;
        const feesTotal = ciclo.contratosTotais * fee;
        const pnl = ciclo.contratosTotais * pontos * vpt - feesTotal;
        r.tps += 1;
        r.sos_max = Math.max(r.sos_max, ciclo.soUsadas);
        registrarPnl(pnl, isGapCandle, candle.gapFromPrev);
        r.eventos.push({ candle: t, tipo: "tp", side: ciclo.side, preco: p, contratos: ciclo.contratosTotais, pnl, viaGap: isGapCandle, gapPct: candle.gapFromPrev });
        ciclo.ativo = false;
        tentarAbrir(t, p, isGapCandle, candle.gapFromPrev);
      } else if (movePct <= -stopFrac) {
        const pontos = -stopFrac * ciclo.precoMedio;
        const feesTotal = ciclo.contratosTotais * fee;
        const pnl = ciclo.contratosTotais * pontos * vpt - feesTotal;
        r.stops += 1;
        r.sos_max = Math.max(r.sos_max, ciclo.soUsadas);
        registrarPnl(pnl, isGapCandle, candle.gapFromPrev);
        r.eventos.push({ candle: t, tipo: "stop", side: ciclo.side, preco: p, contratos: ciclo.contratosTotais, pnl, viaGap: isGapCandle, gapPct: candle.gapFromPrev });
        if (pnl < 0) {
          perdaDoDia += -pnl;
          if (perdaMaxDia > 0 && perdaDoDia >= perdaMaxDia && pauseUntilCandle <= t) {
            pauseUntilCandle = (diaAtual + 1) * candlesPerDay;
            r.guards_pausas_dia += 1;
          }
        }
        ciclo.ativo = false;
        tentarAbrir(t, p, isGapCandle, candle.gapFromPrev);
      } else if (!isGapCandle) {
        const adverseMove = dir * (ciclo.precoOpen - p) / ciclo.precoOpen;
        const proxSO = ciclo.soUsadas + 1;
        if (proxSO <= cfg.modo.max_so && adverseMove * 100 >= distanciaCumulativaSO(cfg, proxSO)) {
          const soAlvo = cfg.moeda.first_order_brl * Math.pow(cfg.modo.mult_volume, proxSO);
          const s = sizeParaMercado(soAlvo, instr, p);
          if (s.contratos > 0) {
            aplicarSO(ciclo, p, s.contratos);
            r.eventos.push({ candle: t, tipo: "so", side: ciclo.side, preco: p, contratos: s.contratos });
          }
        }
      }
    } else {
      tentarAbrir(t, p, isGapCandle, candle.gapFromPrev);
    }

    const dirEq = ciclo.side === "long" ? 1 : -1;
    const flut = ciclo.ativo
      ? ciclo.contratosTotais * dirEq * (p - ciclo.precoMedio) * vpt
      : 0;
    const equity = cfg.capital_brl + r.pnl_realizado_brl + flut;
    r.equityCurve.push(equity);
    if (equity < r.equityMinBrl) {
      r.equityMinBrl = equity;
      r.equityMinPct = (equity / cfg.capital_brl) * 100;
    }
    if (!killSwitch) {
      peakEquity = Math.max(peakEquity, equity);
      if (equityGuardCut > 0 && equity <= equityGuardCut) fecharTudo(t, p, "equity_guard");
      else if (trailPct > 0 && peakEquity > cfg.capital_brl) {
        const dd = ((peakEquity - equity) / peakEquity) * 100;
        if (dd >= trailPct) fecharTudo(t, p, "trailing_dd");
      }
    }
  }

  r.sobreviveu = r.equityMinPct > 30 && !r.killSwitchTripped;
  return r;
}
