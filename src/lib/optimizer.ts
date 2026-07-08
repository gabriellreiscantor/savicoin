// Motor puro do Otimizador de banca e da Anatomia do lucro.
// Sem side-effects; só matemática. Consumido por /estrategias e /dashboard.

export type Perfil = "conservador" | "moderado";
export type PerfilCfg = {
  camadas: number;
  mult_desvio: number;
  mult_volume: number;
  tp_pct: number;    // %
  desvio_pct: number; // % (1º passo)
  sl_pct: number;    // % da posição em stop
};

export const PERFIS: Record<Perfil, PerfilCfg> = {
  conservador: { camadas: 6, mult_desvio: 1.4, mult_volume: 1.5, tp_pct: 1.5, desvio_pct: 1.8, sl_pct: 6 },
  moderado:    { camadas: 7, mult_desvio: 1.5, mult_volume: 1.7, tp_pct: 1.3, desvio_pct: 1.6, sl_pct: 7 },
};

// Ordem por liquidez (Bybit linear USDT perps, top do livro).
export const CORE_COINS = [
  "BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT",
  "ADAUSDT", "AVAXUSDT", "LINKUSDT", "DOTUSDT",  "LTCUSDT",
];

import { minOrderFor } from "./validators";

const MIN_FIRST_USD = 5;
const BUDGET_CAP = 0.7;   // pior caso ≤ 70% da banca
const BASE_PCT   = 0.008; // 0.8% da banca por moeda (1ª ordem alvo)

// Notional total de UM lado, somando 1ª ordem + safety orders.
export function notionalCiclo(first: number, p: PerfilCfg): number {
  let total = 0;
  for (let i = 0; i < p.camadas; i++) total += first * Math.pow(p.mult_volume, i);
  return total;
}

// Notional cumulativo até k camadas usadas (inclui a base).
export function notionalAteCamada(first: number, p: PerfilCfg, k: number): number {
  let total = 0;
  for (let i = 0; i <= k; i++) total += first * Math.pow(p.mult_volume, i);
  return total;
}

export type Otimizado = {
  n_moedas: number;
  first_order: number;
  moedas: string[];
  pior_caso_usd: number;
  banca: number;
  comprometimento_pct: number;
  ciclos_mes_est: number;
  status: "sub" | "ok" | "sobre";
};

export function optimizeBank(banca: number, perfil: Perfil, hedge: boolean, maxCoins = CORE_COINS.length): Otimizado {
  const p = PERFIS[perfil];
  const hedgeMult = hedge ? 2 : 1;
  let best: Otimizado | null = null;
  for (let n = 1; n <= maxCoins; n++) {
    const coins = CORE_COINS.slice(0, n);
    const perCoinMin = Math.max(MIN_FIRST_USD, ...coins.map(minOrderFor));
    const first = Math.max(perCoinMin, (banca * BASE_PCT) / Math.max(1, n));
    const pior = n * notionalCiclo(first, p) * hedgeMult;
    if (pior <= banca * BUDGET_CAP) {
      best = {
        n_moedas: n, first_order: first,
        moedas: coins,
        pior_caso_usd: pior, banca,
        comprometimento_pct: (pior / Math.max(1, banca)) * 100,
        ciclos_mes_est: n * 60,
        status: "ok",
      };
    }
  }
  if (!best) {
    // Nem 1 moeda cabe → devolve config mínima e marca como sobre.
    const coins = CORE_COINS.slice(0, 1);
    const first = Math.max(MIN_FIRST_USD, ...coins.map(minOrderFor));
    const pior = notionalCiclo(first, p) * hedgeMult;
    return {
      n_moedas: 1, first_order: first, moedas: coins,
      pior_caso_usd: pior, banca,
      comprometimento_pct: (pior / Math.max(1, banca)) * 100,
      ciclos_mes_est: 60, status: "sobre",
    };
  }
  // Ajusta status: se comprometimento < 40% → sub-utilizado.
  if (best.comprometimento_pct < 40) best.status = "sub";
  if (best.comprometimento_pct > 85) best.status = "sobre";
  return best;
}

// Régua de escala — mesma config em bancas de referência.
export const RULER_BANDS = [200, 500, 1000, 2500, 5000];

export type RulerPoint = {
  banca: number; n_moedas: number; first_order: number;
  lucro_min: number; lucro_max: number; // faixa em $/mês
  lucro_min_pct: number; lucro_max_pct: number;
};

export function rulerScale(perfil: Perfil, hedge: boolean): RulerPoint[] {
  return RULER_BANDS.map((banca) => {
    const o = optimizeBank(banca, perfil, hedge);
    return {
      banca, n_moedas: o.n_moedas, first_order: o.first_order,
      lucro_min: banca * 0.01, lucro_max: banca * 0.03,
      lucro_min_pct: 1, lucro_max_pct: 3,
    };
  });
}

// ===== Anatomia do lucro =====

export type Anatomia = {
  tp_direto_usd: number;
  tp_camadas_min: number;
  tp_camadas_max: number;
  stop_usd: number;
  ciclos_mes: number;
  n_win: number;
  n_stop: number;
  lucro_bruto: number;
  perda_bruta: number;
  taxas: number;
  resultado: number;
  resultado_pct_banca: number;
};

// Aproximação da "conta do mês" — pensada para dar noção de ordem de grandeza,
// nunca previsão. Freq. típica: TP direto 70%, TP c/ camadas 28%, Stop 2%.
export function anatomiaLucro(first: number, perfil: Perfil, n_moedas: number, banca: number, hedge: boolean, ciclosPorMoeda = 60): Anatomia {
  const p = PERFIS[perfil];
  const hedgeMult = hedge ? 2 : 1;
  const tp = p.tp_pct / 100;

  const tp_direto = first * tp;
  // Após 2 camadas = notional pequeno; após 4 = notional grande. Faixa min/max.
  const notMin = notionalAteCamada(first, p, 2);
  const notMax = notionalAteCamada(first, p, 4);
  const tp_camadas_min = notMin * tp;
  const tp_camadas_max = notMax * tp;
  const notFull = notionalCiclo(first, p);
  const stop_usd = notFull * (p.sl_pct / 100);

  const ciclos_mes = n_moedas * ciclosPorMoeda * hedgeMult;
  const n_win_direto = ciclos_mes * 0.70;
  const n_win_cam    = ciclos_mes * 0.28;
  const n_stop       = ciclos_mes * 0.02;
  const n_win        = n_win_direto + n_win_cam;

  const lucro_bruto = n_win_direto * tp_direto + n_win_cam * ((tp_camadas_min + tp_camadas_max) / 2);
  const perda_bruta = n_stop * stop_usd;
  // Taxa aproximada: 0.02% (maker) × notional médio × 2 (abertura + fechamento).
  const notMedio = (first + notFull) / 2;
  const taxas = ciclos_mes * notMedio * 0.0002 * 2;
  const resultado = lucro_bruto - perda_bruta - taxas;
  return {
    tp_direto_usd: tp_direto,
    tp_camadas_min, tp_camadas_max,
    stop_usd, ciclos_mes, n_win, n_stop,
    lucro_bruto, perda_bruta, taxas, resultado,
    resultado_pct_banca: (resultado / Math.max(1, banca)) * 100,
  };
}

// Utilização real de um portfólio já criado (banner do dashboard).
// Recebe capital_usd, hedge_mode e lista de configs [{first_order_long_usd, first_order_short_usd, ...}].
// Aproxima com perfil "moderado" (7 camadas, mult 1.7) — é conservador o suficiente.
export function utilPortfolio(capital: number, hedge: boolean, cfgs: { first_order_long_usd?: number; first_order_short_usd?: number }[]) {
  const p = PERFIS.moderado;
  let pior = 0;
  for (const c of cfgs) {
    const fl = Number(c.first_order_long_usd ?? 0);
    const fs = Number(c.first_order_short_usd ?? 0);
    if (fl > 0) pior += notionalCiclo(fl, p);
    if (hedge && fs > 0) pior += notionalCiclo(fs, p);
  }
  const pct = (pior / Math.max(1, capital)) * 100;
  return { pior, pct, status: pct < 40 ? "sub" : pct > 85 ? "sobre" : "ok" as "sub" | "ok" | "sobre" };
}
