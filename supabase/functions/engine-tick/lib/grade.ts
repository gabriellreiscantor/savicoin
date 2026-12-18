// Fonte única da montagem de grade DCA.
// Usada pelo engine-tick e pela UI para que orçamento e execução usem a mesma aritmética.

export type GradeStrategy = {
  camadas?: number | string | null;       // total: base + safety orders
  mult_volume: number | string;
  mult_desvio?: number | string | null;
  desvio_pct?: number | string | null;
};

export type GradeLevel = {
  idx: number;
  trigger_pct: number;
  valor_usd: number;
  executado: boolean;
};

export type MontarGradeInput = {
  firstOrderUsd: number | string;
  estrategia: GradeStrategy;
  // Override do portfólio em número de safety orders. Ex.: 4 = base + 4 SOs = 5 camadas totais.
  maxSoOverride?: number | string | null;
  desvioEfetivo?: number | string | null;
  // Para orçamento de pior caso, passe true quando “dobrar 1ª ordem” pode afetar o próximo ciclo.
  // Para execução real, passe true apenas se o ciclo atual estiver em recuperação.
  dobrarPrimeira?: boolean;
};

function finiteNumber(value: number | string | null | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function camadasTotais(estrategia: GradeStrategy, maxSoOverride?: number | string | null): number {
  if (maxSoOverride != null) return Math.max(1, Math.floor(finiteNumber(maxSoOverride, 0)) + 1);
  return Math.max(1, Math.floor(finiteNumber(estrategia.camadas, 1)));
}

export function montarGrade(input: MontarGradeInput): {
  firstUsd: number;
  camadas: number;
  maxSo: number;
  somaMultiplicadores: number;
  totalUsd: number;
  levels: GradeLevel[];
} {
  const camadas = camadasTotais(input.estrategia, input.maxSoOverride);
  const multVolume = finiteNumber(input.estrategia.mult_volume, 1);
  const multDesvio = finiteNumber(input.estrategia.mult_desvio, 1);
  const step0 = finiteNumber(input.desvioEfetivo ?? input.estrategia.desvio_pct, 0);
  const firstUsd = Math.max(0, finiteNumber(input.firstOrderUsd, 0)) * (input.dobrarPrimeira ? 2 : 1);

  const levels: GradeLevel[] = [];
  let totalUsd = firstUsd;
  let somaMultiplicadores = 1;
  let accTrigger = 0;

  for (let i = 1; i < camadas; i++) {
    const volumeMult = Math.pow(multVolume, i);
    somaMultiplicadores += volumeMult;
    const valorUsd = firstUsd * volumeMult;
    totalUsd += valorUsd;

    const step = step0 * Math.pow(multDesvio, i - 1);
    accTrigger += step;
    levels.push({ idx: i, trigger_pct: accTrigger, valor_usd: valorUsd, executado: false });
  }

  return { firstUsd, camadas, maxSo: Math.max(0, camadas - 1), somaMultiplicadores, totalUsd, levels };
}
