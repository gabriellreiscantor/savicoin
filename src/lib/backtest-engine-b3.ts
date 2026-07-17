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

  let killSwitch = false;
  let peakEquity = cfg.capital_brl;
  let diaAtual = 0;
  let perdaDoDia = 0;
  let pauseUntilCandle = -1;

  // First-order (1a camada) — abre no preço do candle 0
  const firstSize = sizeParaMercado(cfg.moeda.first_order_brl, instr, candles[0].price);
  if (firstSize.contratos > 0) {
    abrirFirst(ciclo, candles[0].price, firstSize.contratos);
    r.eventos.push({ candle: 0, tipo: "open", preco: candles[0].price, contratos: firstSize.contratos });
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
      const movePct = (precoAtual - ciclo.precoMedio) / ciclo.precoMedio;
      const pontos = movePct * ciclo.precoMedio;
      const feesTotal = ciclo.contratosTotais * fee;
      const pnl = ciclo.contratosTotais * pontos * vpt - feesTotal;
      registrarPnl(pnl, false);
      r.eventos.push({ candle: t, tipo: "guard_close", preco: precoAtual, contratos: ciclo.contratosTotais, pnl, motivoGuard: motivo });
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

    // reset diário
    const novoDia = Math.floor(t / candlesPerDay);
    if (novoDia !== diaAtual) {
      diaAtual = novoDia;
      perdaDoDia = 0;
    }

    // ==== CIRCUIT BREAKER: pregão congelado ====
    if (candle.circuitBreaker) {
      r.circuit_breaker_candles += 1;
      // Equity curve mantém marcação a mercado, mas nenhuma ordem executa
      const flut = ciclo.ativo
        ? ciclo.contratosTotais * (p - ciclo.precoMedio) * vpt
        : 0;
      r.equityCurve.push(cfg.capital_brl + r.pnl_realizado_brl + flut);
      continue;
    }

    // ==== GAP DE ABERTURA: pula camadas ====
    const isGapCandle = candle.isDayOpen && candle.gapFromPrev !== 0;
    if (isGapCandle && ciclo.ativo) {
      r.gaps_totais += 1;
      // Detecta SOs que "cairiam" no meio do gap sem fillar
      const dropFromOpen = (ciclo.precoOpen - p) / ciclo.precoOpen;
      const proxSO = ciclo.soUsadas + 1;
      if (proxSO <= cfg.modo.max_so && dropFromOpen * 100 >= distanciaCumulativaSO(cfg, proxSO)) {
        r.gaps_que_pularam_so += 1;
      }
    }

    if (ciclo.ativo) {
      const movePct = (p - ciclo.precoMedio) / ciclo.precoMedio;
      // TP
      if (movePct >= tpFrac) {
        const pontos = tpFrac * ciclo.precoMedio;
        const feesTotal = ciclo.contratosTotais * fee;
        const pnl = ciclo.contratosTotais * pontos * vpt - feesTotal;
        r.tps += 1;
        r.sos_max = Math.max(r.sos_max, ciclo.soUsadas);
        registrarPnl(pnl, isGapCandle, candle.gapFromPrev);
        r.eventos.push({ candle: t, tipo: "tp", preco: p, contratos: ciclo.contratosTotais, pnl, viaGap: isGapCandle, gapPct: candle.gapFromPrev });
        ciclo.ativo = false;
        if (!killSwitch && t >= pauseUntilCandle) {
          const s = sizeParaMercado(cfg.moeda.first_order_brl, instr, p);
          if (s.contratos > 0) {
            abrirFirst(ciclo, p, s.contratos);
            r.eventos.push({ candle: t, tipo: "open", preco: p, contratos: s.contratos });
          }
        }
      }
      // STOP
      else if (movePct <= -stopFrac) {
        const pontos = -stopFrac * ciclo.precoMedio;
        const feesTotal = ciclo.contratosTotais * fee;
        const pnl = ciclo.contratosTotais * pontos * vpt - feesTotal;
        r.stops += 1;
        r.sos_max = Math.max(r.sos_max, ciclo.soUsadas);
        registrarPnl(pnl, isGapCandle, candle.gapFromPrev);
        r.eventos.push({ candle: t, tipo: "stop", preco: p, contratos: ciclo.contratosTotais, pnl, viaGap: isGapCandle, gapPct: candle.gapFromPrev });
        if (pnl < 0) {
          perdaDoDia += -pnl;
          if (perdaMaxDia > 0 && perdaDoDia >= perdaMaxDia && pauseUntilCandle <= t) {
            pauseUntilCandle = (diaAtual + 1) * candlesPerDay;
            r.guards_pausas_dia += 1;
          }
        }
        ciclo.ativo = false;
        if (!killSwitch && t >= pauseUntilCandle) {
          const s = sizeParaMercado(cfg.moeda.first_order_brl, instr, p);
          if (s.contratos > 0) {
            abrirFirst(ciclo, p, s.contratos);
            r.eventos.push({ candle: t, tipo: "open", preco: p, contratos: s.contratos });
          }
        }
      }
      // SO — só dispara em candle NÃO-gap (grid intraday); gap pula camada
      else if (!isGapCandle) {
        const dropFromOpen = (ciclo.precoOpen - p) / ciclo.precoOpen;
        const proxSO = ciclo.soUsadas + 1;
        if (proxSO <= cfg.modo.max_so && dropFromOpen * 100 >= distanciaCumulativaSO(cfg, proxSO)) {
          const soAlvo = cfg.moeda.first_order_brl * Math.pow(cfg.modo.mult_volume, proxSO);
          const s = sizeParaMercado(soAlvo, instr, p);
          if (s.contratos > 0) {
            aplicarSO(ciclo, p, s.contratos);
            r.eventos.push({ candle: t, tipo: "so", preco: p, contratos: s.contratos });
          }
        }
      }
    } else if (!killSwitch && t >= pauseUntilCandle) {
      const s = sizeParaMercado(cfg.moeda.first_order_brl, instr, p);
      if (s.contratos > 0) {
        abrirFirst(ciclo, p, s.contratos);
        r.eventos.push({ candle: t, tipo: "open", preco: p, contratos: s.contratos });
      }
    }

    // Equity + guards
    const flut = ciclo.ativo
      ? ciclo.contratosTotais * (p - ciclo.precoMedio) * vpt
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
