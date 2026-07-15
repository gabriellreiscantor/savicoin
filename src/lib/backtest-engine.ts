// Simulador de portfólio DCA + hedge contra séries históricas.
// AVISO: é aproximação — o engine real na produção tem detalhes adicionais
// (taxas exatas, funding, arredondamentos por exchange, filtros de tendência,
// circuit breakers, safeties parciais). Aqui o objetivo é dar uma noção
// realista de: sobreviveu? quantos stops? PnL final? drawdown?
//
// Modelo:
// - Um ciclo abre com "first order" ao preço P0.
// - Cada Safety Order (SO) i dispara quando o preço se afasta da média em
//   sum(desvio_pct * mult_desvio^k, k=0..i) percentual (queda p/ long, alta p/ short).
// - Tamanho da SO_i = first_order * mult_volume^(i+1).
// - Take Profit: fecha o ciclo quando (preço − média)/média >= tp_pct (long)
//   ou média>preço p/ short. Realiza lucro na base "valor USD × tp_pct × alavancagem".
// - Stop Loss: fecha e realiza prejuízo quando o percentual contra passa de stop_loss_pct.
// - Após TP ou Stop, um novo ciclo começa no candle seguinte no preço corrente.

export type PortfolioSimConfig = {
  capital_usd: number;
  hedge_mode: boolean;
  stop_loss_pct: number; // ex 7 (%)
  modo: {
    max_so: number;
    base_pct: number; // não usado direto — só first_order.
    desvio_pct: number; // % base pra 1a SO
    mult_desvio: number;
    mult_volume: number;
    tp_pct: number; // ex 0.9 (%)
  };
  moedas: Array<{
    symbol: string;
    first_order_long_usd: number;
    first_order_short_usd: number;
    alavancagem: number;
    posicao: "long" | "short" | "long+short";
    dobrar_long: boolean;
    dobrar_short: boolean;
  }>;
  // Guardas top-level do engine real. Se omitidas, aplica padrões (70% / 15% / 7%).
  guards?: {
    equity_guard_cut_loss_usd?: number; // fecha tudo + kill_switch quando equity <= isso
    trailing_dd_pct?: number;           // fecha tudo + kill_switch quando drawdown do pico >= isso
    perda_maxima_dia_usd?: number;      // pausa aberturas por 24h quando perda do dia >= isso
    candlesPerDay?: number;             // default 24 (candle horário)
  };
};


type CicloState = {
  ativo: boolean;
  precoOpen: number; // preço no início do ciclo
  qtdTotal: number; // qty acumulada em USD "notional" (soma de tamanhos com peso)
  usdSize: number; // somatório de USD usado (base × leverage descontado)
  avgPreco: number;
  soUsadas: number;
  ticksAbertos: number;
};

export type SymbolResult = {
  symbol: string;
  pnl_long: number;
  pnl_short: number;
  stops_long: number;
  stops_short: number;
  tps_long: number;
  tps_short: number;
  max_dd_flutuante: number; // pior PnL não-realizado atingido no cenário
  sos_max_long: number; // máximo de SOs usadas em um ciclo long
  sos_max_short: number;
  eventos: Array<{ candle: number; tipo: "open" | "so" | "tp" | "stop"; lado: "long" | "short"; preco: number; pnl?: number }>;
};

export type BacktestResult = {
  simbolos: SymbolResult[];
  totais: {
    pnl_total: number;
    pnl_long: number;
    pnl_short: number;
    stops: number;
    tps: number;
    max_dd_flutuante: number;
    sobreviveu: boolean; // false se equity caiu abaixo de 30% do capital em algum momento
    equityMinPct: number; // % do capital no pior momento
    killSwitchTripped: boolean;
    guardHit: null | "equity_guard" | "trailing_dd";
    guardHitAtCandle: number | null;
    diasPausados: number; // qtde de vezes que a perda máxima do dia parou aberturas
  };
  equityCurve: number[]; // por candle
  precoRelBTC: number[]; // reprisada
  precoRelAlt: number[]; // com beta aplicado
};


function novoCiclo(): CicloState {
  return { ativo: false, precoOpen: 0, qtdTotal: 0, usdSize: 0, avgPreco: 0, soUsadas: 0, ticksAbertos: 0 };
}

function abrirFirst(c: CicloState, preco: number, usd: number) {
  c.ativo = true;
  c.precoOpen = preco;
  c.qtdTotal = usd / preco;
  c.usdSize = usd;
  c.avgPreco = preco;
  c.soUsadas = 0;
  c.ticksAbertos = 0;
}

function aplicarSO(c: CicloState, preco: number, usd: number) {
  const newQtd = usd / preco;
  const totalQtd = c.qtdTotal + newQtd;
  c.avgPreco = (c.qtdTotal * c.avgPreco + newQtd * preco) / totalQtd;
  c.qtdTotal = totalQtd;
  c.usdSize += usd;
  c.soUsadas += 1;
}

// Distância cumulativa até a SO n (0-indexed): sum_{k=0..n-1} desvio*mult^k
function distanciaCumulativaSO(cfg: PortfolioSimConfig, i: number): number {
  const { desvio_pct, mult_desvio } = cfg.modo;
  let acc = 0;
  for (let k = 0; k < i; k++) acc += desvio_pct * Math.pow(mult_desvio, k);
  return acc;
}

export function simular(cfg: PortfolioSimConfig, precosRel: number[], altBeta: number): BacktestResult {
  const sims: SymbolResult[] = [];
  const capitalPorMoeda = cfg.capital_usd / Math.max(1, cfg.moedas.length);

  // Alt series (beta aplicado ao movimento em relação a 1.0)
  const precoAlt = precosRel.map((p) => 1 + (p - 1) * altBeta);

  // Curva de equity global; começa em capital total, incrementa por PnL realizado + PnL não-realizado
  const equityCurve: number[] = [];
  const pnlRealizadoAcum = { valor: 0 };
  const pnlFlutuantePorSim: number[] = [];

  // Estado por moeda (long e short quando hedge)
  type MoedaState = {
    ehLong: boolean;
    ehShort: boolean;
    ciclo_long: CicloState;
    ciclo_short: CicloState;
    r: SymbolResult;
    firstOrderLong: number;
    firstOrderShort: number;
    alav: number;
    dobrarLong: boolean;
    dobrarShort: boolean;
  };
  const states: MoedaState[] = cfg.moedas.map((m) => ({
    ehLong: m.posicao === "long" || m.posicao === "long+short",
    ehShort: (m.posicao === "short" || m.posicao === "long+short") && cfg.hedge_mode,
    ciclo_long: novoCiclo(),
    ciclo_short: novoCiclo(),
    firstOrderLong: Number(m.first_order_long_usd) || 0,
    firstOrderShort: Number(m.first_order_short_usd) || 0,
    alav: Number(m.alavancagem) || 1,
    dobrarLong: !!m.dobrar_long,
    dobrarShort: !!m.dobrar_short,
    r: {
      symbol: m.symbol,
      pnl_long: 0,
      pnl_short: 0,
      stops_long: 0,
      stops_short: 0,
      tps_long: 0,
      tps_short: 0,
      max_dd_flutuante: 0,
      sos_max_long: 0,
      sos_max_short: 0,
      eventos: [],
    },
  }));

  // Ciclo inicial de cada moeda no candle 0
  for (const st of states) {
    const p0 = precoAlt[0];
    if (st.ehLong && st.firstOrderLong > 0) {
      abrirFirst(st.ciclo_long, p0, st.firstOrderLong * (st.dobrarLong ? 2 : 1));
      st.r.eventos.push({ candle: 0, tipo: "open", lado: "long", preco: p0 });
    }
    if (st.ehShort && st.firstOrderShort > 0) {
      abrirFirst(st.ciclo_short, p0, st.firstOrderShort * (st.dobrarShort ? 2 : 1));
      st.r.eventos.push({ candle: 0, tipo: "open", lado: "short", preco: p0 });
    }
  }

  const tpFrac = cfg.modo.tp_pct / 100;
  const stopFrac = cfg.stop_loss_pct / 100;

  for (let t = 1; t < precoAlt.length; t++) {
    const p = precoAlt[t];
    let pnlFlutuanteAgora = 0;

    for (const st of states) {
      // ============ LONG ============
      if (st.ehLong) {
        const c = st.ciclo_long;
        if (c.ativo) {
          c.ticksAbertos++;
          const movePct = (p - c.avgPreco) / c.avgPreco; // positivo = a favor do long
          // TP
          if (movePct >= tpFrac) {
            const pnl = c.usdSize * tpFrac * st.alav;
            st.r.pnl_long += pnl;
            st.r.tps_long += 1;
            pnlRealizadoAcum.valor += pnl;
            st.r.eventos.push({ candle: t, tipo: "tp", lado: "long", preco: p, pnl });
            st.r.sos_max_long = Math.max(st.r.sos_max_long, c.soUsadas);
            // reabre no próximo tick
            abrirFirst(c, p, st.firstOrderLong * (st.dobrarLong ? 2 : 1));
            continue;
          }
          // Stop
          if (movePct <= -stopFrac) {
            const pnl = -c.usdSize * stopFrac * st.alav;
            st.r.pnl_long += pnl;
            st.r.stops_long += 1;
            pnlRealizadoAcum.valor += pnl;
            st.r.eventos.push({ candle: t, tipo: "stop", lado: "long", preco: p, pnl });
            st.r.sos_max_long = Math.max(st.r.sos_max_long, c.soUsadas);
            abrirFirst(c, p, st.firstOrderLong * (st.dobrarLong ? 2 : 1));
            continue;
          }
          // SO? dispara quando queda cumulativa a partir do OPEN atinge distancia cumulativa da próxima SO
          const dropFromOpen = (c.precoOpen - p) / c.precoOpen; // positivo se caiu
          const proxSO = c.soUsadas + 1;
          if (proxSO <= cfg.modo.max_so && dropFromOpen * 100 >= distanciaCumulativaSO(cfg, proxSO)) {
            const soSize = st.firstOrderLong * Math.pow(cfg.modo.mult_volume, proxSO);
            aplicarSO(c, p, soSize);
            st.r.eventos.push({ candle: t, tipo: "so", lado: "long", preco: p });
          }
          // PnL flutuante atual
          const flut = c.usdSize * movePct * st.alav;
          pnlFlutuanteAgora += flut;
          st.r.max_dd_flutuante = Math.min(st.r.max_dd_flutuante, flut);
        }
      }
      // ============ SHORT ============
      if (st.ehShort) {
        const c = st.ciclo_short;
        if (c.ativo) {
          c.ticksAbertos++;
          const movePct = (c.avgPreco - p) / c.avgPreco; // positivo = a favor do short
          if (movePct >= tpFrac) {
            const pnl = c.usdSize * tpFrac * st.alav;
            st.r.pnl_short += pnl;
            st.r.tps_short += 1;
            pnlRealizadoAcum.valor += pnl;
            st.r.eventos.push({ candle: t, tipo: "tp", lado: "short", preco: p, pnl });
            st.r.sos_max_short = Math.max(st.r.sos_max_short, c.soUsadas);
            abrirFirst(c, p, st.firstOrderShort * (st.dobrarShort ? 2 : 1));
            continue;
          }
          if (movePct <= -stopFrac) {
            const pnl = -c.usdSize * stopFrac * st.alav;
            st.r.pnl_short += pnl;
            st.r.stops_short += 1;
            pnlRealizadoAcum.valor += pnl;
            st.r.eventos.push({ candle: t, tipo: "stop", lado: "short", preco: p, pnl });
            st.r.sos_max_short = Math.max(st.r.sos_max_short, c.soUsadas);
            abrirFirst(c, p, st.firstOrderShort * (st.dobrarShort ? 2 : 1));
            continue;
          }
          // SO short: dispara quando ALTA cumulativa a partir do OPEN atinge distancia cumulativa da próxima SO
          const riseFromOpen = (p - c.precoOpen) / c.precoOpen;
          const proxSO = c.soUsadas + 1;
          if (proxSO <= cfg.modo.max_so && riseFromOpen * 100 >= distanciaCumulativaSO(cfg, proxSO)) {
            const soSize = st.firstOrderShort * Math.pow(cfg.modo.mult_volume, proxSO);
            aplicarSO(c, p, soSize);
            st.r.eventos.push({ candle: t, tipo: "so", lado: "short", preco: p });
          }
          const flut = c.usdSize * movePct * st.alav;
          pnlFlutuanteAgora += flut;
          st.r.max_dd_flutuante = Math.min(st.r.max_dd_flutuante, flut);
        }
      }
    }
    pnlFlutuantePorSim.push(pnlFlutuanteAgora);
    equityCurve.push(cfg.capital_usd + pnlRealizadoAcum.valor + pnlFlutuanteAgora);
  }

  // Fecha o que sobrou como flutuante ao final (marca a mercado — não realiza)
  for (const st of states) {
    sims.push(st.r);
  }

  const pnl_long = sims.reduce((s, x) => s + x.pnl_long, 0);
  const pnl_short = sims.reduce((s, x) => s + x.pnl_short, 0);
  const pnl_total = pnl_long + pnl_short;
  const stops = sims.reduce((s, x) => s + x.stops_long + x.stops_short, 0);
  const tps = sims.reduce((s, x) => s + x.tps_long + x.tps_short, 0);
  const max_dd_flutuante = Math.min(0, ...pnlFlutuantePorSim);
  const equityMin = Math.min(...equityCurve);
  const equityMinPct = (equityMin / cfg.capital_usd) * 100;
  const sobreviveu = equityMinPct > 30;
  // Descarta capitalPorMoeda — não é usado; evita warning
  void capitalPorMoeda;

  return {
    simbolos: sims,
    totais: { pnl_total, pnl_long, pnl_short, stops, tps, max_dd_flutuante, sobreviveu, equityMinPct },
    equityCurve,
    precoRelBTC: precosRel,
    precoRelAlt: precoAlt,
  };
}
