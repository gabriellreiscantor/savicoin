// Anatomia do lucro — única sobrevivente do optimizer antigo.
// Não tem PERFIS/CORE_COINS/optimizeBank/rulerScale próprios: aquilo era 3ª cópia da
// matemática de grade e contradizia o SaviSetup (BUDGET_CAP 70% vs 40%, MIN $5 vs HL $10,
// leverage fixo 2x, hedge toggle impossível em one-way). Toda escolha de estratégia,
// número de moedas e leverage vive em `savisetup.ts` → `gerarSetup()`; toda montagem de
// grade vive em `_shared/grade.ts` → `montarGrade()`. Esta função consome os dois.
//
// Chamadas legadas (`anatomiaLucro(first, perfil, ...)`) foram substituídas por
// `anatomiaLucro(first, est, ...)` passando a estratégia real do config_estrategias.

import { montarGrade, type GradeStrategy } from "../../supabase/functions/_shared/grade";

// Taxa Hyperliquid perps (ida + volta, taker+maker): ~0.045% ao ciclo.
// Fonte: docs HL + validators.ts. Substitui o antigo chute de 0.04%.
export const HL_FEE_ROUNDTRIP = 0.00045;

// Stop padrão como fração do notional cheio da grade. Aproximação usada só na
// anatomia: cada moeda tem SL configurável em USD; aqui não temos essa info.
const STOP_PCT_DEFAULT = 0.07;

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

// Notional cumulativo até a camada k (base incluída), usando o mesmo motor da execução.
function notionalAteCamada(first: number, est: GradeStrategy, k: number): number {
  const g = montarGrade({ firstOrderUsd: first, estrategia: est });
  let total = g.firstUsd;
  for (const lv of g.levels) {
    if (lv.idx > k) break;
    total += lv.valor_usd;
  }
  return total;
}

/**
 * Estimativa mensal para "de onde sai o lucro" — ordem de grandeza, não previsão.
 * Frequências (70% TP direto, 28% TP após camadas, 2% stop) são heurísticas exibidas
 * como estimativa na UI; ciclos/moeda ~ 60/mês em oscilação normal.
 */
export function anatomiaLucro(
  first: number,
  est: GradeStrategy & { tp_pct?: number | string | null },
  n_moedas: number,
  banca: number,
  hedge: boolean,
  ciclosPorMoeda = 60,
): Anatomia {
  const g = montarGrade({ firstOrderUsd: first, estrategia: est });
  const tp = Math.max(0, Number(est.tp_pct ?? 1.0)) / 100;
  const notFull = g.totalUsd;
  const notMin = notionalAteCamada(first, est, 2);
  const notMax = notionalAteCamada(first, est, 4);
  const tp_direto = first * tp;
  const tp_camadas_min = notMin * tp;
  const tp_camadas_max = notMax * tp;
  const stop_usd = notFull * STOP_PCT_DEFAULT;

  const hedgeMult = hedge ? 2 : 1;
  const ciclos_mes = n_moedas * ciclosPorMoeda * hedgeMult;
  const n_win_direto = ciclos_mes * 0.70;
  const n_win_cam    = ciclos_mes * 0.28;
  const n_stop       = ciclos_mes * 0.02;
  const n_win        = n_win_direto + n_win_cam;

  const lucro_bruto = n_win_direto * tp_direto + n_win_cam * ((tp_camadas_min + tp_camadas_max) / 2);
  const perda_bruta = n_stop * stop_usd;
  const notMedio = (first + notFull) / 2;
  const taxas = ciclos_mes * notMedio * HL_FEE_ROUNDTRIP;
  const resultado = lucro_bruto - perda_bruta - taxas;
  return {
    tp_direto_usd: tp_direto,
    tp_camadas_min, tp_camadas_max,
    stop_usd, ciclos_mes, n_win, n_stop,
    lucro_bruto, perda_bruta, taxas, resultado,
    resultado_pct_banca: (resultado / Math.max(1, banca)) * 100,
  };
}
