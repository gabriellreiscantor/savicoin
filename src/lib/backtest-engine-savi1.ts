// Extensão do backtest-engine.ts com os 3 blocos opcionais do SAVI-1.
// Blocos default OFF → rodando com flags off, produz números IDÊNTICOS ao
// backtest-engine.ts original (regressão zero, ver seção "smoke" do harness).
//
// Bloco 1 — Trailing Take Profit: ao bater tp_pct, arma rastreamento e só fecha
//   quando o preço devolve trailing_dev_pct do pico. Piso = TP original.
// Bloco 2 — Entrada condicionada por RSI: primeira ordem só sai se RSI14 respeitar
//   o teto (long) ou piso (short). Safeties intactas.
// Bloco 3 — Stop Loss por zona: se o preço romper sl_zona_pct além da ÚLTIMA
//   camada possível da grade, fecha o ciclo inteiro (mesmo antes do stop_loss_pct).
//
// Simulação também tokena "saídas melhoradas por trailing" e "$ extra vs TP fixo"
// para a métrica pedida pelo veredito.

export type Savi1Flags = {
  trailing_tp?: boolean;
  trailing_dev_pct?: number; // % do peak que o preço pode devolver (fallback fixo)
  trailing_dev_atr_mult?: number; // multiplicador do ATR14(1h) — sobrepõe trailing_dev_pct quando setado
  entrada_rsi?: boolean;
  rsi_long_max?: number;
  rsi_short_min?: number;
  sl_zona_pct?: number; // % além da última camada
  desvio_atr_mult?: number; // multiplicador do ATR14(1h) para espaçamento — sobrepõe desvio fixo (floor = modo.desvio_pct)
};

export type Savi1SimConfig = {
  capital_usd: number;
  hedge_mode: boolean;
  stop_loss_pct: number;
  modo: {
    max_so: number;
    desvio_pct: number;
    mult_desvio: number;
    mult_volume: number;
    tp_pct: number;
  };
  moedas: Array<{
    symbol: string;
    first_order_long_usd: number;
    first_order_short_usd: number;
    alavancagem: number;
    posicao: "long" | "short" | "long+short";
    dobrar_long?: boolean;
    dobrar_short?: boolean;
  }>;
  guards?: {
    equity_guard_cut_loss_usd?: number;
    trailing_dd_pct?: number;
    perda_maxima_dia_usd?: number;
    candlesPerDay?: number;
  };
  savi1?: Savi1Flags;
};

export type Savi1Result = {
  pnl_total: number;
  equity_curve: number[];
  equity_min_pct: number;
  sobreviveu: boolean;
  killSwitch: boolean;
  guardHit: null | "equity_guard" | "trailing_dd";
  guardHitAtCandle: number | null;
  stops: number;
  tps: number;
  tps_trailing: number;
  trailing_extra_usd: number; // ganho adicional acumulado vs TP fixo no mesmo ponto
  sl_zona_hits: number;
  rsi_blocks: number;
  ciclos_abertos: number;
  sos_max: number;
  candles: number;
};

type CicloState = {
  ativo: boolean;
  precoOpen: number;
  qtdTotal: number;
  usdSize: number;
  avgPreco: number;
  soUsadas: number;
  trailing_armed: boolean;
  trailing_peak: number;
  trailing_alvo: number; // preço-do-TP-original (piso)
  desvio_step0: number; // desvio efetivo (%) do 1º passo — capturado no abrir()
  trailing_dev_frac: number; // deviation do trailing capturada no arm()
};

function novoCiclo(): CicloState {
  return {
    ativo: false, precoOpen: 0, qtdTotal: 0, usdSize: 0, avgPreco: 0, soUsadas: 0,
    trailing_armed: false, trailing_peak: 0, trailing_alvo: 0,
    desvio_step0: 0, trailing_dev_frac: 0,
  };
}

function abrir(c: CicloState, preco: number, usd: number, desvio_step0: number) {
  c.ativo = true;
  c.precoOpen = preco;
  c.qtdTotal = usd / preco;
  c.usdSize = usd;
  c.avgPreco = preco;
  c.soUsadas = 0;
  c.trailing_armed = false;
  c.trailing_peak = 0;
  c.trailing_alvo = 0;
  c.desvio_step0 = desvio_step0;
  c.trailing_dev_frac = 0;
}


function aplicarSO(c: CicloState, preco: number, usd: number) {
  const newQtd = usd / preco;
  const totalQtd = c.qtdTotal + newQtd;
  c.avgPreco = (c.qtdTotal * c.avgPreco + newQtd * preco) / totalQtd;
  c.qtdTotal = totalQtd;
  c.usdSize += usd;
  c.soUsadas += 1;
}

function distSO(step0Pct: number, multDesvio: number, i: number): number {
  let acc = 0;
  for (let k = 0; k < i; k++) acc += step0Pct * Math.pow(multDesvio, k);
  return acc;
}

// RSI14 clássico (Wilder). Se não houver histórico suficiente, retorna 50 (neutro).
function rsi14(precos: number[], idx: number): number {
  const period = 14;
  if (idx < period) return 50;
  let gains = 0, losses = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const d = precos[i] - precos[i - 1];
    if (d > 0) gains += d; else losses -= d;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

// ATR14 aproximado a partir de closes 1h: média móvel de |Δclose|/close × 100.
// Precisão suficiente pro backtest (TR real precisaria de high/low; para spacing
// dinâmico o proxy captura o regime de volatilidade que interessa).
function atrPct14(precos: number[], idx: number): number {
  const period = 14;
  if (idx < period + 1) return 0;
  let acc = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    acc += Math.abs(precos[i] - precos[i - 1]) / precos[i];
  }
  return (acc / period) * 100;
}


export function simularSavi1(cfg: Savi1SimConfig, precos: number[], altBeta = 1.0): Savi1Result {
  const flags: Savi1Flags = cfg.savi1 ?? {};
  const precoAlt = precos.map((p) => 1 + (p - 1) * altBeta);

  const tpFrac = cfg.modo.tp_pct / 100;
  const stopFrac = cfg.stop_loss_pct / 100;
  const trailingFrac = (flags.trailing_dev_pct ?? 0) / 100;
  const slZonaFrac = (flags.sl_zona_pct ?? 0) / 100;
  // Última camada (para sl_zona) é per-ciclo agora — depende do step0 efetivo (fixo ou ATR).
  // Calculamos on-the-fly usando c.desvio_step0.
  const fallbackStep0Pct = cfg.modo.desvio_pct;

  const equityGuardCut = Number(cfg.guards?.equity_guard_cut_loss_usd ?? cfg.capital_usd * 0.70);
  const trailPct = Number(cfg.guards?.trailing_dd_pct ?? 15);
  const perdaMaxDia = Number(cfg.guards?.perda_maxima_dia_usd ?? cfg.capital_usd * 0.07);
  const candlesPerDay = Math.max(1, Number(cfg.guards?.candlesPerDay ?? 24));

  type MState = {
    ehLong: boolean; ehShort: boolean;
    ciclo_long: CicloState; ciclo_short: CicloState;
    foLong: number; foShort: number; alav: number;
    dobLong: boolean; dobShort: boolean;
  };
  const states: MState[] = cfg.moedas.map((m) => ({
    ehLong: m.posicao === "long" || m.posicao === "long+short",
    ehShort: (m.posicao === "short" || m.posicao === "long+short") && cfg.hedge_mode,
    ciclo_long: novoCiclo(), ciclo_short: novoCiclo(),
    foLong: Number(m.first_order_long_usd) || 0,
    foShort: Number(m.first_order_short_usd) || 0,
    alav: Number(m.alavancagem) || 1,
    dobLong: !!m.dobrar_long, dobShort: !!m.dobrar_short,
  }));

  const equity_curve: number[] = [];
  let pnlReal = 0;
  let peakEq = cfg.capital_usd;
  let killSwitch = false;
  let guardHit: null | "equity_guard" | "trailing_dd" = null;
  let guardAt: number | null = null;
  let diaAtual = 0, perdaDia = 0, pauseUntil = -1;
  const out: Savi1Result = {
    pnl_total: 0, equity_curve: [], equity_min_pct: 100, sobreviveu: true,
    killSwitch: false, guardHit: null, guardHitAtCandle: null,
    stops: 0, tps: 0, tps_trailing: 0, trailing_extra_usd: 0,
    sl_zona_hits: 0, rsi_blocks: 0, ciclos_abertos: 0, sos_max: 0,
    candles: precoAlt.length,
  };

  // Abrir ciclo inicial (respeitando RSI se ligado)
  const tryOpen = (c: CicloState, side: "long" | "short", firstUsd: number, dob: boolean, t: number) => {
    if (killSwitch || t < pauseUntil || firstUsd <= 0) return;
    if (flags.entrada_rsi) {
      const r = rsi14(precoAlt, t);
      if (side === "long" && r > (flags.rsi_long_max ?? 100)) { out.rsi_blocks++; return; }
      if (side === "short" && r < (flags.rsi_short_min ?? 0)) { out.rsi_blocks++; return; }
    }
    // Espaçamento efetivo desta abertura: ATR (se configurado) OU fixo do modo. Piso = modo.desvio_pct.
    let step0Pct = fallbackStep0Pct;
    if (flags.desvio_atr_mult && flags.desvio_atr_mult > 0) {
      const atrP = atrPct14(precoAlt, t);
      step0Pct = Math.max(fallbackStep0Pct, flags.desvio_atr_mult * atrP);
    }
    abrir(c, precoAlt[t], firstUsd * (dob ? 2 : 1), step0Pct);
    out.ciclos_abertos++;
  };

  // t=0: tenta abrir tudo
  for (const st of states) {
    if (st.ehLong) tryOpen(st.ciclo_long, "long", st.foLong, st.dobLong, 0);
    if (st.ehShort) tryOpen(st.ciclo_short, "short", st.foShort, st.dobShort, 0);
  }

  function fecharTudo(t: number, p: number, motivo: "equity_guard" | "trailing_dd") {
    for (const st of states) {
      for (const [c, side] of [[st.ciclo_long, "long"], [st.ciclo_short, "short"]] as const) {
        if (!c.ativo) continue;
        const mv = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
        pnlReal += c.usdSize * mv * st.alav;
        c.ativo = false;
      }
    }
    killSwitch = true; guardHit = motivo; guardAt = t;
  }

  function fecharPnl(c: CicloState, side: "long" | "short", st: MState, p: number, tipo: "tp" | "tp_trailing" | "stop" | "sl_zona", t: number) {
    let pnl = 0;
    if (tipo === "tp" || tipo === "tp_trailing") {
      const movePct = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
      pnl = c.usdSize * movePct * st.alav;
      out.tps++;
      if (tipo === "tp_trailing") {
        out.tps_trailing++;
        // extra vs TP fixo: quanto o preço andou além do TP original antes de fechar
        const baseTpMove = tpFrac;
        const extraMove = Math.max(0, movePct - baseTpMove);
        out.trailing_extra_usd += c.usdSize * extraMove * st.alav;
      }
    } else if (tipo === "stop") {
      pnl = -c.usdSize * stopFrac * st.alav;
      out.stops++;
    } else {
      // sl_zona: prejuízo real ao preço p (pior que stop_loss_pct em muitos casos)
      const movePct = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
      pnl = c.usdSize * movePct * st.alav;
      out.sl_zona_hits++;
    }
    pnlReal += pnl;
    if (pnl < 0) perdaDia += -pnl;
    c.ativo = false;
    // reabrir
    const firstUsd = side === "long" ? st.foLong : st.foShort;
    const dob = side === "long" ? st.dobLong : st.dobShort;
    tryOpen(c, side, firstUsd, dob, t);
  }

  function processarCiclo(c: CicloState, side: "long" | "short", st: MState, p: number, t: number) {
    if (!c.ativo) {
      // ciclo fechado — tenta reabrir
      const firstUsd = side === "long" ? st.foLong : st.foShort;
      const dob = side === "long" ? st.dobLong : st.dobShort;
      tryOpen(c, side, firstUsd, dob, t);
      return;
    }
    const movePct = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;

    // Bloco 3 — sl_zona: rompeu além da última camada?
    if (flags.sl_zona_pct && slZonaFrac > 0) {
      const dropFromOpen = side === "long" ? (c.precoOpen - p) / c.precoOpen : (p - c.precoOpen) / c.precoOpen;
      const ultimaCamadaFrac = distSO(c.desvio_step0, cfg.modo.mult_desvio, cfg.modo.max_so) / 100;
      const zonaLimite = ultimaCamadaFrac + slZonaFrac;
      if (dropFromOpen >= zonaLimite) {
        fecharPnl(c, side, st, p, "sl_zona", t);
        return;
      }
    }

    // Bloco 1 — trailing: se armado, atualiza peak e fecha ao devolver
    if (c.trailing_armed) {
      const dev = c.trailing_dev_frac;
      if (side === "long") {
        c.trailing_peak = Math.max(c.trailing_peak, p);
        const devolveu = (c.trailing_peak - p) / c.trailing_peak;
        if (devolveu >= dev && p >= c.trailing_alvo) {
          fecharPnl(c, side, st, p, "tp_trailing", t);
          return;
        }
      } else {
        c.trailing_peak = c.trailing_peak === 0 ? p : Math.min(c.trailing_peak, p);
        const devolveu = (p - c.trailing_peak) / c.trailing_peak;
        if (devolveu >= dev && p <= c.trailing_alvo) {
          fecharPnl(c, side, st, p, "tp_trailing", t);
          return;
        }
      }
    } else if (movePct >= tpFrac) {
      // Bateu TP
      if (flags.trailing_tp) {
        // Trailing dev: ATR-based (se configurado) OU fixo. Capturado no arm() pra ficar
        // congelado durante o rastreamento (evita oscilar dev enquanto persegue peak).
        let devFrac = trailingFrac;
        if (flags.trailing_dev_atr_mult && flags.trailing_dev_atr_mult > 0) {
          const atrP = atrPct14(precoAlt, t);
          devFrac = (flags.trailing_dev_atr_mult * atrP) / 100;
        }
        if (devFrac > 0) {
          c.trailing_armed = true;
          c.trailing_peak = p;
          c.trailing_dev_frac = devFrac;
          // piso: preço-do-TP original
          c.trailing_alvo = side === "long" ? c.avgPreco * (1 + tpFrac) : c.avgPreco * (1 - tpFrac);
        } else {
          fecharPnl(c, side, st, p, "tp", t);
          return;
        }
      } else {
        fecharPnl(c, side, st, p, "tp", t);
        return;
      }
    }

    if (movePct <= -stopFrac) {
      fecharPnl(c, side, st, p, "stop", t);
      return;
    }

    // Safety orders
    const moveFromOpen = side === "long" ? (c.precoOpen - p) / c.precoOpen : (p - c.precoOpen) / c.precoOpen;
    const prox = c.soUsadas + 1;
    const firstUsd = side === "long" ? st.foLong : st.foShort;
    if (prox <= cfg.modo.max_so && moveFromOpen * 100 >= distSO(c.desvio_step0, cfg.modo.mult_desvio, prox)) {
      const soSize = firstUsd * Math.pow(cfg.modo.mult_volume, prox);
      aplicarSO(c, p, soSize);
      out.sos_max = Math.max(out.sos_max, c.soUsadas);
    }
  }



  for (let t = 1; t < precoAlt.length; t++) {
    const p = precoAlt[t];
    const novoDia = Math.floor(t / candlesPerDay);
    if (novoDia !== diaAtual) {
      diaAtual = novoDia;
      perdaDia = 0;
    }
    if (perdaMaxDia > 0 && perdaDia >= perdaMaxDia) pauseUntil = (diaAtual + 1) * candlesPerDay;

    let flut = 0;
    for (const st of states) {
      if (st.ehLong) processarCiclo(st.ciclo_long, "long", st, p, t);
      if (st.ehShort) processarCiclo(st.ciclo_short, "short", st, p, t);
      for (const [c, side] of [[st.ciclo_long, "long"], [st.ciclo_short, "short"]] as const) {
        if (!c.ativo) continue;
        const mv = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
        flut += c.usdSize * mv * st.alav;
      }
    }
    const eq = cfg.capital_usd + pnlReal + flut;
    equity_curve.push(eq);
    if (!killSwitch) {
      peakEq = Math.max(peakEq, eq);
      if (equityGuardCut > 0 && eq <= equityGuardCut) fecharTudo(t, p, "equity_guard");
      else if (trailPct > 0 && peakEq > cfg.capital_usd) {
        const dd = ((peakEq - eq) / peakEq) * 100;
        if (dd >= trailPct) fecharTudo(t, p, "trailing_dd");
      }
    }
  }

  out.pnl_total = pnlReal;
  out.equity_curve = equity_curve;
  const eqMin = Math.min(...equity_curve);
  out.equity_min_pct = (eqMin / cfg.capital_usd) * 100;
  out.killSwitch = killSwitch;
  out.guardHit = guardHit;
  out.guardHitAtCandle = guardAt;
  out.sobreviveu = out.equity_min_pct > 30 && !killSwitch;
  return out;
}

// =====================================================================
// simularSavi1Multi — versão multi-série com CAPITAL/GUARDS COMPARTILHADOS.
// Espelha o motor de produção: 1 portfólio, N moedas, curva de equity única,
// guards coletivos (equity_guard, trailing_dd, perda_maxima_dia).
//
// Diferença do simularSavi1: aceita `precosPorMoeda` — uma série de preços por
// cfg.moedas[i]. Todas as séries devem ter o MESMO comprimento (mesmo grid t).
// Não aplica altBeta (as séries já vêm prontas).
// =====================================================================
export function simularSavi1Multi(cfg: Savi1SimConfig, precosPorMoeda: number[][]): Savi1Result {
  if (precosPorMoeda.length !== cfg.moedas.length) {
    throw new Error(`precosPorMoeda.length (${precosPorMoeda.length}) != cfg.moedas.length (${cfg.moedas.length})`);
  }
  const T = precosPorMoeda[0].length;
  for (const p of precosPorMoeda) if (p.length !== T) throw new Error("séries de preço com comprimentos diferentes");

  const flags: Savi1Flags = cfg.savi1 ?? {};
  const tpFrac = cfg.modo.tp_pct / 100;
  const stopFrac = cfg.stop_loss_pct / 100;
  const trailingFrac = (flags.trailing_dev_pct ?? 0) / 100;
  const slZonaFrac = (flags.sl_zona_pct ?? 0) / 100;
  const fallbackStep0Pct = cfg.modo.desvio_pct;

  const equityGuardCut = Number(cfg.guards?.equity_guard_cut_loss_usd ?? cfg.capital_usd * 0.70);
  const trailPct = Number(cfg.guards?.trailing_dd_pct ?? 15);
  const perdaMaxDia = Number(cfg.guards?.perda_maxima_dia_usd ?? cfg.capital_usd * 0.07);
  const candlesPerDay = Math.max(1, Number(cfg.guards?.candlesPerDay ?? 24));

  type MState = {
    idx: number;
    ehLong: boolean; ehShort: boolean;
    ciclo_long: CicloState; ciclo_short: CicloState;
    foLong: number; foShort: number; alav: number;
    dobLong: boolean; dobShort: boolean;
  };
  const states: MState[] = cfg.moedas.map((m, i) => ({
    idx: i,
    ehLong: m.posicao === "long" || m.posicao === "long+short",
    ehShort: (m.posicao === "short" || m.posicao === "long+short") && cfg.hedge_mode,
    ciclo_long: novoCiclo(), ciclo_short: novoCiclo(),
    foLong: Number(m.first_order_long_usd) || 0,
    foShort: Number(m.first_order_short_usd) || 0,
    alav: Number(m.alavancagem) || 1,
    dobLong: !!m.dobrar_long, dobShort: !!m.dobrar_short,
  }));

  const equity_curve: number[] = [];
  let pnlReal = 0;
  let peakEq = cfg.capital_usd;
  let killSwitch = false;
  let guardHit: null | "equity_guard" | "trailing_dd" = null;
  let guardAt: number | null = null;
  let diaAtual = 0, perdaDia = 0, pauseUntil = -1;
  const out: Savi1Result = {
    pnl_total: 0, equity_curve: [], equity_min_pct: 100, sobreviveu: true,
    killSwitch: false, guardHit: null, guardHitAtCandle: null,
    stops: 0, tps: 0, tps_trailing: 0, trailing_extra_usd: 0,
    sl_zona_hits: 0, rsi_blocks: 0, ciclos_abertos: 0, sos_max: 0,
    candles: T,
  };

  const tryOpen = (c: CicloState, side: "long" | "short", firstUsd: number, dob: boolean, st: MState, t: number) => {
    if (killSwitch || t < pauseUntil || firstUsd <= 0) return;
    const serie = precosPorMoeda[st.idx];
    if (flags.entrada_rsi) {
      const r = rsi14(serie, t);
      if (side === "long" && r > (flags.rsi_long_max ?? 100)) { out.rsi_blocks++; return; }
      if (side === "short" && r < (flags.rsi_short_min ?? 0)) { out.rsi_blocks++; return; }
    }
    let step0Pct = fallbackStep0Pct;
    if (flags.desvio_atr_mult && flags.desvio_atr_mult > 0) {
      const atrP = atrPct14(serie, t);
      step0Pct = Math.max(fallbackStep0Pct, flags.desvio_atr_mult * atrP);
    }
    abrir(c, serie[t], firstUsd * (dob ? 2 : 1), step0Pct);
    out.ciclos_abertos++;
  };

  // t=0: abre tudo
  for (const st of states) {
    if (st.ehLong) tryOpen(st.ciclo_long, "long", st.foLong, st.dobLong, st, 0);
    if (st.ehShort) tryOpen(st.ciclo_short, "short", st.foShort, st.dobShort, st, 0);
  }

  function fecharTudo(t: number, motivo: "equity_guard" | "trailing_dd") {
    for (const st of states) {
      const p = precosPorMoeda[st.idx][t];
      for (const [c, side] of [[st.ciclo_long, "long"], [st.ciclo_short, "short"]] as const) {
        if (!c.ativo) continue;
        const mv = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
        pnlReal += c.usdSize * mv * st.alav;
        c.ativo = false;
      }
    }
    killSwitch = true; guardHit = motivo; guardAt = t;
  }

  function fecharPnl(c: CicloState, side: "long" | "short", st: MState, p: number, tipo: "tp" | "tp_trailing" | "stop" | "sl_zona", t: number) {
    let pnl = 0;
    if (tipo === "tp") {
      // Alinhado ao engine antigo: TP como ordem-limite que enche em avg × (1+tpFrac).
      // Ganho realizado = usdSize × tpFrac × alav (não movePct do candle, que pode overshoot).
      pnl = c.usdSize * tpFrac * st.alav;
      out.tps++;
    } else if (tipo === "tp_trailing") {
      // Trailing captura o overshoot real (é essa a razão do bloco existir).
      const movePct = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
      pnl = c.usdSize * movePct * st.alav;
      out.tps++;
      out.tps_trailing++;
      const extraMove = Math.max(0, movePct - tpFrac);
      out.trailing_extra_usd += c.usdSize * extraMove * st.alav;
    } else if (tipo === "stop") {
      pnl = -c.usdSize * stopFrac * st.alav;
      out.stops++;
    } else {
      const movePct = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
      pnl = c.usdSize * movePct * st.alav;
      out.sl_zona_hits++;
    }

    pnlReal += pnl;
    if (pnl < 0) {
      perdaDia += -pnl;
      // Alinhado ao engine antigo: pausa por perda-máxima-dia é setada INLINE ao stop,
      // bloqueando reopen imediato no mesmo tick.
      if (perdaMaxDia > 0 && perdaDia >= perdaMaxDia && pauseUntil <= t) {
        pauseUntil = (diaAtual + 1) * candlesPerDay;
      }
    }
    c.ativo = false;
    const firstUsd = side === "long" ? st.foLong : st.foShort;
    const dob = side === "long" ? st.dobLong : st.dobShort;
    tryOpen(c, side, firstUsd, dob, st, t);

  }

  function processarCiclo(c: CicloState, side: "long" | "short", st: MState, t: number) {
    const serie = precosPorMoeda[st.idx];
    const p = serie[t];
    if (!c.ativo) {
      const firstUsd = side === "long" ? st.foLong : st.foShort;
      const dob = side === "long" ? st.dobLong : st.dobShort;
      tryOpen(c, side, firstUsd, dob, st, t);
      return;
    }
    const movePct = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;

    if (flags.sl_zona_pct && slZonaFrac > 0) {
      const dropFromOpen = side === "long" ? (c.precoOpen - p) / c.precoOpen : (p - c.precoOpen) / c.precoOpen;
      const ultimaCamadaFrac = distSO(c.desvio_step0, cfg.modo.mult_desvio, cfg.modo.max_so) / 100;
      const zonaLimite = ultimaCamadaFrac + slZonaFrac;
      if (dropFromOpen >= zonaLimite) { fecharPnl(c, side, st, p, "sl_zona", t); return; }
    }

    if (c.trailing_armed) {
      const dev = c.trailing_dev_frac;
      if (side === "long") {
        c.trailing_peak = Math.max(c.trailing_peak, p);
        const devolveu = (c.trailing_peak - p) / c.trailing_peak;
        if (devolveu >= dev && p >= c.trailing_alvo) { fecharPnl(c, side, st, p, "tp_trailing", t); return; }
      } else {
        c.trailing_peak = c.trailing_peak === 0 ? p : Math.min(c.trailing_peak, p);
        const devolveu = (p - c.trailing_peak) / c.trailing_peak;
        if (devolveu >= dev && p <= c.trailing_alvo) { fecharPnl(c, side, st, p, "tp_trailing", t); return; }
      }
    } else if (movePct >= tpFrac) {
      if (flags.trailing_tp) {
        let devFrac = trailingFrac;
        if (flags.trailing_dev_atr_mult && flags.trailing_dev_atr_mult > 0) {
          const atrP = atrPct14(serie, t);
          devFrac = (flags.trailing_dev_atr_mult * atrP) / 100;
        }
        if (devFrac > 0) {
          c.trailing_armed = true;
          c.trailing_peak = p;
          c.trailing_dev_frac = devFrac;
          c.trailing_alvo = side === "long" ? c.avgPreco * (1 + tpFrac) : c.avgPreco * (1 - tpFrac);
        } else { fecharPnl(c, side, st, p, "tp", t); return; }
      } else { fecharPnl(c, side, st, p, "tp", t); return; }
    }

    if (movePct <= -stopFrac) { fecharPnl(c, side, st, p, "stop", t); return; }

    const moveFromOpen = side === "long" ? (c.precoOpen - p) / c.precoOpen : (p - c.precoOpen) / c.precoOpen;
    const prox = c.soUsadas + 1;
    const firstUsd = side === "long" ? st.foLong : st.foShort;
    if (prox <= cfg.modo.max_so && moveFromOpen * 100 >= distSO(c.desvio_step0, cfg.modo.mult_desvio, prox)) {
      const soSize = firstUsd * Math.pow(cfg.modo.mult_volume, prox);
      aplicarSO(c, p, soSize);
      out.sos_max = Math.max(out.sos_max, c.soUsadas);
    }
  }

  for (let t = 1; t < T; t++) {
    const novoDia = Math.floor(t / candlesPerDay);
    if (novoDia !== diaAtual) { diaAtual = novoDia; perdaDia = 0; }
    if (perdaMaxDia > 0 && perdaDia >= perdaMaxDia) pauseUntil = (diaAtual + 1) * candlesPerDay;

    let flut = 0;
    for (const st of states) {
      const p = precosPorMoeda[st.idx][t];
      if (st.ehLong) processarCiclo(st.ciclo_long, "long", st, t);
      if (st.ehShort) processarCiclo(st.ciclo_short, "short", st, t);
      for (const [c, side] of [[st.ciclo_long, "long"], [st.ciclo_short, "short"]] as const) {
        if (!c.ativo) continue;
        const mv = side === "long" ? (p - c.avgPreco) / c.avgPreco : (c.avgPreco - p) / c.avgPreco;
        flut += c.usdSize * mv * st.alav;
      }
    }
    const eq = cfg.capital_usd + pnlReal + flut;
    equity_curve.push(eq);
    if (!killSwitch) {
      peakEq = Math.max(peakEq, eq);
      if (equityGuardCut > 0 && eq <= equityGuardCut) fecharTudo(t, "equity_guard");
      else if (trailPct > 0 && peakEq > cfg.capital_usd) {
        const dd = ((peakEq - eq) / peakEq) * 100;
        if (dd >= trailPct) fecharTudo(t, "trailing_dd");
      }
    }
  }

  out.pnl_total = pnlReal;
  out.equity_curve = equity_curve;
  const eqMin = Math.min(...equity_curve);
  out.equity_min_pct = (eqMin / cfg.capital_usd) * 100;
  out.killSwitch = killSwitch;
  out.guardHit = guardHit;
  out.guardHitAtCandle = guardAt;
  out.sobreviveu = out.equity_min_pct > 30 && !killSwitch;
  return out;
}

