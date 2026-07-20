// SaviSetup v2 — auto-parametrização de portfólio com alavancagem + perfil de risco.
// Pura, sem side-effects. Alimentada pelo mesmo montarGrade() do engine.
//
// Física:
//   custoMargem(moeda) = montarGrade(...).totalUsd / leverage
//   Regra 40/60 vale sobre MARGEM (não notional). Guards intocáveis.
//
// Regras (ordem):
//   1) Reserva 40/60 em margem.
//   2) MAX_LEVERAGE plataforma = 10; teto por ativo lido de HYPERLIQUID_LEVERAGE_CAP.
//   3) Motor 'spot' → leverage=1, só long, bull_ai. Motor 'perp' → hedge quando cabe.
//   4) Perfil de risco modula: default lev, tamanho da faixa de moedas, e estratégia máx.
//   5) Sanidade: distanciaLiquidacaoPct DEVE ser > distanciaEquityGuardPct. Se não,
//      reduzir leverage automaticamente (disjuntor antes do abismo).
//   6) FO alvo CT2u: cap*0.08/N, clamp [minOrderFor(symbol), 100].
//   7) SL em USD = 40 × FO, clamp p/ 0.8× perda-até-guard em setups com 1-2 moedas.

import { montarGrade, type GradeStrategy } from "../../supabase/functions/_shared/grade.ts";
import { minOrderFor } from "./validators";

export const MAX_GRID_PCT = 0.40;
export const MAX_LEVERAGE = 10;

// Hyperliquid opera em modo one-way (netted): long+short simultâneos no MESMO ativo na
// mesma conta é impossível. Fonte: https://hyperliquid.gitbook.io/hyperliquid-docs/trading/perpetuals
// Quando/se hedge mode nativo sair, flipar essa constante reabilita o caminho hedge em 1 linha.
export const EXCHANGE_SUPPORTS_HEDGE = false;

export type Motor = "spot" | "perp";
export type PerfilRisco = "seguro" | "medio" | "ousado";

export interface SetupInput {
  capitalUsd: number;
  motor: Motor;
  leverage?: number;
  perfilRisco?: PerfilRisco;
  // Se fornecido, o allocator só escolhe símbolos presentes no universe da HL
  // (nomes puros: "BTC", "SOL", ...). Padrão: sem filtro (compat com backtests).
  universo?: Set<string>;
}


export interface SetupResultCoin {
  symbol: string;
  firstOrderUsd: number;
  stopLossUsd: number;
  leverage: number; // leverage efetivamente aplicado nessa moeda (clamp pelo teto do ativo)
}

export interface SetupResult {
  valido: boolean;
  motivoInvalido?: string;
  estrategia: string;
  hedge: boolean;
  motor: Motor;
  capitalUsd: number;             // capital de origem do setup — herdado pelo wizard no Apply
  leverage: number;               // leverage médio do portfólio (o efetivamente aplicado por moeda pode variar quando o teto do ativo é menor)
  perfilRisco: PerfilRisco;
  moedas: SetupResultCoin[];

  custoGradeTotal: number;        // MARGEM total (grade cheia / leverage), soma
  pctCapitalEmGrade: number;      // 0..100 — % do capital em margem
  margemLivre: number;
  distanciaLiquidacaoPct: number; // queda % até liquidação (aprox. 100/leverage)
  distanciaEquityGuardPct: number;// queda % (grade cheia) até equity guard disparar
  guards: {
    equityGuardPct: number;
    profitGuardPct: number;
    perdaDiaPct: number;
  };
  avisos: string[];
}

type EstDef = GradeStrategy & { key: string; lados: "long" | "long+short" };
const EST_AI: EstDef          = { key: "ai",          camadas: 6, mult_volume: 1.5, mult_desvio: 1.30, desvio_pct: 1.2, lados: "long+short" };
const EST_BULL_AI: EstDef     = { key: "bull_ai",     camadas: 6, mult_volume: 1.5, mult_desvio: 1.30, desvio_pct: 1.0, lados: "long" };
const EST_MILLIONAIRE: EstDef = { key: "millionaire", camadas: 7, mult_volume: 2.0, mult_desvio: 1.25, desvio_pct: 1.0, lados: "long+short" };

// Catálogo por liquidez, com cheap-tier primeiro pra capital pequeno.
export const CATALOGO_POR_LIQUIDEZ = [
  "XRPUSDT", "DOGEUSDT", "ADAUSDT", "LINKUSDT", "AVAXUSDT",
  "DOTUSDT", "ATOMUSDT", "NEARUSDT", "AAVEUSDT", "CRVUSDT",
  "MATICUSDT", "ARBUSDT", "OPUSDT", "TRXUSDT", "SHIB1000USDT",
  "BNBUSDT", "LTCUSDT", "SOLUSDT",
  "ETHUSDT", "BTCUSDT",
];

// Teto de alavanca por ativo (Hyperliquid, tabela estática — atualizar quando exchange mudar).
// Fonte: hyperliquid docs / mainnet listings.
export const HYPERLIQUID_LEVERAGE_CAP: Record<string, number> = {
  BTCUSDT: 40, ETHUSDT: 25, SOLUSDT: 20, BNBUSDT: 10, LTCUSDT: 10,
  XRPUSDT: 20, DOGEUSDT: 10, ADAUSDT: 10, LINKUSDT: 10, AVAXUSDT: 10,
  DOTUSDT: 10, ATOMUSDT: 10, NEARUSDT: 10, AAVEUSDT: 10, CRVUSDT: 5,
  MATICUSDT: 10, ARBUSDT: 10, OPUSDT: 10, TRXUSDT: 5, SHIB1000USDT: 5,
};
export function leverageCapFor(symbol: string): number {
  return Math.min(MAX_LEVERAGE, HYPERLIQUID_LEVERAGE_CAP[symbol] ?? MAX_LEVERAGE);
}

// Defaults de leverage por perfil (motor perp).
const LEV_POR_PERFIL: Record<PerfilRisco, number> = { seguro: 2, medio: 3, ousado: 5 };

// Faixa de nº moedas por capital (base "medio"). Perfil escala.
function faixaMoedasBase(capital: number): { min: number; max: number; perdaDiaPct: number } {
  if (capital < 500)   return { min: 1, max: 2, perdaDiaPct: 6.0 };
  if (capital < 1500)  return { min: 2, max: 4, perdaDiaPct: 6.5 };
  if (capital < 5000)  return { min: 4, max: 8, perdaDiaPct: 7.0 };
  if (capital < 15000) return { min: 8, max: 12, perdaDiaPct: 7.5 };
  return { min: 12, max: 20, perdaDiaPct: 7.5 };
}
function faixaMoedas(capital: number, perfil: PerfilRisco) {
  const b = faixaMoedasBase(capital);
  if (perfil === "seguro")  return { min: Math.max(1, Math.floor(b.min * 0.8)), max: Math.max(1, Math.floor(b.max * 0.7)), perdaDiaPct: b.perdaDiaPct };
  if (perfil === "ousado")  return { min: b.min, max: Math.max(b.max + 1, Math.floor(b.max * 1.2)), perdaDiaPct: b.perdaDiaPct };
  return b;
}

function custoMargemMoeda(firstUsd: number, est: EstDef, hedge: boolean, leverage: number): number {
  const g = montarGrade({ firstOrderUsd: firstUsd, estrategia: est });
  return (g.totalUsd * (hedge ? 2 : 1)) / leverage;
}

// Notional em USD (grade cheia, um lado — pra cálculo de distancia até guard).
function notionalGradeMoeda(firstUsd: number, est: EstDef): number {
  return montarGrade({ firstOrderUsd: firstUsd, estrategia: est }).totalUsd;
}

// Estratégias candidatas conforme motor + perfil.
function candidatas(motor: Motor, perfil: PerfilRisco): EstDef[] {
  if (motor === "spot") return [EST_BULL_AI];
  if (perfil === "seguro")  return [EST_AI];
  if (perfil === "ousado")  return [EST_MILLIONAIRE, EST_AI];
  return [EST_MILLIONAIRE, EST_AI];
}

// Tenta calcular setup pra (est, hedge, leverage) fixos. Retorna null se não cabe.
function calcularSetup(
  input: SetupInput,
  est: EstDef,
  hedgeAlvo: boolean,
  leverageAlvo: number,
  perfil: PerfilRisco,
): SetupResult | null {
  const capital = input.capitalUsd;
  const faixa = faixaMoedas(capital, perfil);
  const avisos: string[] = [];

  const gradeSum = montarGrade({ firstOrderUsd: 1, estrategia: est }).totalUsd;
  const hedgeMul = hedgeAlvo ? 2 : 1;

  // Filtra catálogo pelo universe da HL (fail-open: sem filtro = catálogo cheio).
  const catalogo = input.universo && input.universo.size > 0
    ? CATALOGO_POR_LIQUIDEZ.filter((s) => input.universo!.has(s.replace(/USDT$/, "")))
    : CATALOGO_POR_LIQUIDEZ;
  if (catalogo.length === 0) return null;

  for (let n = faixa.max; n >= 1; n--) {
    if (n > catalogo.length) continue; // faixa pede mais moedas que o catálogo — desce.
    const simbolos = catalogo.slice(0, n);


    // Leverage efetivo por moeda: min(pedido, teto do ativo).
    const levsPorMoeda = simbolos.map((s) => Math.min(leverageAlvo, leverageCapFor(s)));
    const levMin = Math.min(...levsPorMoeda);

    const foAlvoCt2u = (capital * 0.08) / n;
    // Budget em MARGEM por moeda. Usa levMin como piso conservador pra dimensionar.
    const budgetMargemPorMoeda = (capital * MAX_GRID_PCT) / (n * hedgeMul);
    const foMaxPor40 = (budgetMargemPorMoeda * levMin) / gradeSum;
    const foTeto = Math.min(foAlvoCt2u, foMaxPor40, 100);

    let algumInviavel = false;
    const fos = simbolos.map((s) => {
      const piso = minOrderFor(s);
      if (foTeto < piso) { algumInviavel = true; return piso; }
      return foTeto;
    });
    if (algumInviavel) continue;

    // Custo total em MARGEM (usando leverage efetivo por moeda).
    let custoMargemTotal = 0;
    let notionalTotal = 0;
    fos.forEach((fo, i) => {
      custoMargemTotal += custoMargemMoeda(fo, est, hedgeAlvo, levsPorMoeda[i]);
      // Notional considera 1 lado só (na queda, short compensa long em hedge — aprox 0 líquido,
      // mas conservador: usa long side pra estimar distância até guard).
      notionalTotal += notionalGradeMoeda(fo, est);
    });
    const pctMargem = (custoMargemTotal / capital) * 100;
    if (pctMargem > MAX_GRID_PCT * 100 + 0.01) continue;

    if (n < faixa.min) avisos.push(`operando com ${n} moeda(s) — abaixo do ideal (${faixa.min}) para este capital/perfil.`);

    const equityGuardPct = 70;
    const perdaAteGuardUsd = capital * (1 - equityGuardPct / 100);
    const distanciaEquityGuardPct = notionalTotal > 0 ? (perdaAteGuardUsd / notionalTotal) * 100 : Infinity;
    // Liquidação aprox 1º grau (ignora manutenção; ok pra sinalização).
    // Usa lev médio ponderado por notional (na prática o menor lev entre moedas é limitante).
    const levMedio = levsPorMoeda.reduce((a, b) => a + b, 0) / levsPorMoeda.length;
    const distanciaLiquidacaoPct = 100 / levMedio;

    const moedas: SetupResultCoin[] = simbolos.map((s, i) => {
      let sl = Math.round(fos[i] * 40 * 100) / 100;
      if (sl >= perdaAteGuardUsd && simbolos.length <= 2) {
        sl = Math.round(0.8 * perdaAteGuardUsd * 100) / 100;
      }
      return {
        symbol: s,
        firstOrderUsd: Math.round(fos[i] * 100) / 100,
        stopLossUsd: sl,
        leverage: levsPorMoeda[i],
      };
    });

    // Aviso: SL sombra
    const shadowed = moedas.filter((m) => m.stopLossUsd >= perdaAteGuardUsd);
    if (shadowed.length > 0) {
      avisos.push(`SL de ${shadowed.length} moeda(s) nunca dispara — equity guard age antes em -$${perdaAteGuardUsd.toFixed(0)}.`);
    }
    // Aviso: teto do ativo forçou downgrade de leverage
    const clamped = simbolos.filter((s, i) => levsPorMoeda[i] < leverageAlvo);
    if (clamped.length > 0) {
      avisos.push(`leverage ${leverageAlvo}x clampado pelo teto do ativo em ${clamped.length} moeda(s) — usando o teto de cada.`);
    }
    // Aviso: alavanca alta
    if (leverageAlvo > 5) {
      avisos.push(`acima de 5x o equity guard dispara com correções pequenas (~${distanciaEquityGuardPct.toFixed(1)}%) — resets frequentes.`);
    }
    // Comparação guard × liquidação
    if (distanciaLiquidacaoPct <= distanciaEquityGuardPct + 0.5) {
      avisos.push(`liquidação (~${distanciaLiquidacaoPct.toFixed(1)}%) ≤ equity guard (~${distanciaEquityGuardPct.toFixed(1)}%) — disjuntor não protege. Reduzindo leverage.`);
      return null; // aciona retry com leverage menor
    } else {
      avisos.push(`disjuntor OK: guard dispara em ~${distanciaEquityGuardPct.toFixed(1)}% de queda, liquidação só em ~${distanciaLiquidacaoPct.toFixed(1)}%.`);
    }

    return {
      valido: true,
      estrategia: est.key,
      hedge: hedgeAlvo,
      motor: input.motor,
      capitalUsd: capital,

      leverage: Math.round(levMedio * 10) / 10,
      perfilRisco: perfil,
      moedas,
      custoGradeTotal: Math.round(custoMargemTotal * 100) / 100,
      pctCapitalEmGrade: Math.round(pctMargem * 10) / 10,
      margemLivre: Math.round((capital - custoMargemTotal) * 100) / 100,
      distanciaLiquidacaoPct: Math.round(distanciaLiquidacaoPct * 10) / 10,
      distanciaEquityGuardPct: Math.round(distanciaEquityGuardPct * 10) / 10,
      guards: { equityGuardPct, profitGuardPct: 130, perdaDiaPct: faixa.perdaDiaPct },
      avisos,
    };
  }
  return null;
}

export function gerarSetup(input: SetupInput): SetupResult {
  const capital = Number(input.capitalUsd);
  const motor = input.motor;
  const perfil: PerfilRisco = input.perfilRisco ?? "medio";

  if (!Number.isFinite(capital) || capital <= 0) {
    return invalido("capital inválido", motor, perfil);
  }

  // Resolve leverage inicial.
  let leverageInicial: number;
  const preAvisos: string[] = [];
  if (motor === "spot") {
    if (input.leverage != null && input.leverage !== 1) {
      preAvisos.push("motor spot ignora leverage — forçado 1x.");
    }
    leverageInicial = 1;
  } else {
    const pedido = input.leverage ?? LEV_POR_PERFIL[perfil];
    if (pedido > MAX_LEVERAGE) preAvisos.push(`leverage ${pedido}x acima do teto da plataforma — clampado em ${MAX_LEVERAGE}x.`);
    if (pedido < 1) preAvisos.push(`leverage ${pedido}x inválido — usando 1x.`);
    leverageInicial = Math.max(1, Math.min(MAX_LEVERAGE, Math.floor(pedido)));
  }

  const cands = candidatas(motor, perfil);

  // Loop: tenta cada estratégia e cada leverage descendo até disjuntor ficar sã.
  for (const est of cands) {
    for (let lev = leverageInicial; lev >= 1; lev--) {
      const podeHedge = EXCHANGE_SUPPORTS_HEDGE && motor === "perp" && est.lados === "long+short";
      if (podeHedge) {
        const r = calcularSetup(input, est, true, lev, perfil);
        if (r) { r.avisos.unshift(...preAvisos); if (lev < leverageInicial) r.avisos.unshift(`leverage reduzido de ${leverageInicial}x → ${lev}x para o disjuntor agir antes da liquidação.`); return r; }
      }
      const rSolo = calcularSetup(input, est, false, lev, perfil);
      if (rSolo) {
        rSolo.avisos.unshift(...preAvisos);
        if (!EXCHANGE_SUPPORTS_HEDGE && motor === "perp") {
          rSolo.avisos.push("Hyperliquid opera em modo one-way — hedge indisponível; setup em solo com freio de correlação ativo.");
        } else if (podeHedge) {
          rSolo.avisos.push("hedge indisponível para este capital/leverage — usando solo.");
        }
        if (lev < leverageInicial) rSolo.avisos.unshift(`leverage reduzido de ${leverageInicial}x → ${lev}x para o disjuntor agir antes da liquidação.`);
        return rSolo;
      }
    }
  }

  return invalido("nenhuma estratégia coube em 40% do capital mesmo em 1x", motor, perfil);
}

function invalido(motivo: string, motor: Motor, perfil: PerfilRisco): SetupResult {
  return {
    valido: false,
    motivoInvalido: motivo,
    estrategia: motor === "spot" ? "bull_ai" : "ai",
    hedge: false,
    motor,
    capitalUsd: 0,

    leverage: 1,
    perfilRisco: perfil,
    moedas: [],
    custoGradeTotal: 0,
    pctCapitalEmGrade: 0,
    margemLivre: 0,
    distanciaLiquidacaoPct: 0,
    distanciaEquityGuardPct: 0,
    guards: { equityGuardPct: 70, profitGuardPct: 130, perdaDiaPct: 7 },
    avisos: [],
  };
}

export const SAVISETUP_ESTRATEGIAS = { ai: EST_AI, bull_ai: EST_BULL_AI, millionaire: EST_MILLIONAIRE };
