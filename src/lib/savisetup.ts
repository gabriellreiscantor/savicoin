// SaviSetup — auto-parametrização inteligente de portfólio.
// Pura, sem side-effects. Alimentada pelo mesmo montarGrade() do engine.
//
// Regras (ordem):
//   1) Reserva 40/60: soma das grades cheias <= 40% do capital.
//   2) Piso por estratégia calculado dinamicamente via montarGrade + MAX_GRID_PCT.
//   3) Escalonamento de moedas por faixa de capital (adaptado da planilha CoinTech2u p/ 1x).
//   4) FO alvo = capital * 0.08 / N, com clamp [minOrderFor(symbol), $100].
//   5) SL em USD = 40 × FO (modelo CoinTech2u).
//   6) Motor: spot => só long (bull_ai); perp1x => hedge se orçamento sustenta,
//      senão solo (ai).
//   7) Guards em % (equity 70, profit 130, perda_dia 6-7.5 conforme faixa).

import { montarGrade, type GradeStrategy } from "../../supabase/functions/_shared/grade.ts";
import { minOrderFor } from "./validators";

export const MAX_GRID_PCT = 0.40;

export type Motor = "spot" | "perp1x";
export type PerfilRisco = "auto" | "conservador" | "agressivo";

export interface SetupInput {
  capitalUsd: number;
  motor: Motor;
  perfilRisco?: PerfilRisco;
}

export interface SetupResultCoin {
  symbol: string;
  firstOrderUsd: number;
  stopLossUsd: number;
}

export interface SetupResult {
  valido: boolean;
  motivoInvalido?: string;
  estrategia: string;         // ai | bull_ai | millionaire
  hedge: boolean;
  motor: Motor;
  moedas: SetupResultCoin[];
  custoGradeTotal: number;
  pctCapitalEmGrade: number;  // 0..100
  margemLivre: number;
  guards: {
    equityGuardPct: number;   // 70
    profitGuardPct: number;   // 130
    perdaDiaPct: number;      // 6..7.5
  };
  avisos: string[];
}

// Estratégias hard-coded a partir de config_estrategias (fonte é o banco;
// aqui replicamos apenas os parâmetros necessários pro allocator).
// Se o banco mudar, atualizar aqui.
type EstDef = GradeStrategy & { key: string; lados: "long" | "long+short" };
const EST_AI: EstDef        = { key: "ai",          camadas: 6, mult_volume: 1.5, mult_desvio: 1.30, desvio_pct: 1.2, lados: "long+short" };
const EST_BULL_AI: EstDef   = { key: "bull_ai",     camadas: 6, mult_volume: 1.5, mult_desvio: 1.30, desvio_pct: 1.0, lados: "long" };
const EST_MILLIONAIRE: EstDef = { key: "millionaire", camadas: 7, mult_volume: 2.0, mult_desvio: 1.25, desvio_pct: 1.0, lados: "long+short" };

// Catálogo por liquidez efetiva, mas ordenado pra que capitais pequenos peguem primeiro
// as moedas com menor min-order real da Bybit (XRP/DOGE/ADA ≈ $5 vs SOL ≈ $18, BTC ≈ $110).
// A ordem base é: cheap-tier ($5) por liquidez → mid-tier (BNB/LTC/SOL) → majors (ETH/BTC).
// Se você trocar min-orders em validators.ts, ajuste aqui também.
export const CATALOGO_POR_LIQUIDEZ = [
  // $5-tier — priorizadas pra capital pequeno (< $1.5k). Ordem por liquidez interna.
  "XRPUSDT", "DOGEUSDT", "ADAUSDT", "LINKUSDT", "AVAXUSDT",
  "DOTUSDT", "ATOMUSDT", "NEARUSDT", "AAVEUSDT", "CRVUSDT",
  "MATICUSDT", "ARBUSDT", "OPUSDT", "TRXUSDT", "SHIB1000USDT",
  // Mid-tier
  "BNBUSDT", "LTCUSDT", "SOLUSDT",
  // Majors — exigem capital robusto pra grade cheia caber em 40%.
  "ETHUSDT", "BTCUSDT",
];

// Faixas nº de moedas alvo (min, max).
function faixaMoedas(capital: number): { min: number; max: number; perdaDiaPct: number } {
  if (capital < 500)    return { min: 1, max: 2, perdaDiaPct: 6.0 };
  if (capital < 1500)   return { min: 2, max: 4, perdaDiaPct: 6.5 };
  if (capital < 5000)   return { min: 4, max: 8, perdaDiaPct: 7.0 };
  if (capital < 15000)  return { min: 8, max: 12, perdaDiaPct: 7.5 };
  return { min: 12, max: 20, perdaDiaPct: 7.5 };
}

// Custo da grade cheia para 1 moeda considerando hedge (dobra).
function custoGradeMoeda(firstUsd: number, est: EstDef, hedge: boolean): number {
  const g = montarGrade({ firstOrderUsd: firstUsd, estrategia: est });
  return g.totalUsd * (hedge ? 2 : 1);
}

// Piso de capital por moeda pra estratégia (com FO mínimo $5) respeitando 40%.
export function pisoCapitalPorMoeda(est: EstDef, hedge: boolean): number {
  const custoMin = custoGradeMoeda(5, est, hedge);
  return custoMin / MAX_GRID_PCT;
}

// Escolhe estratégias candidatas conforme motor + preferência de perfil.
function candidatas(motor: Motor, perfil: PerfilRisco): EstDef[] {
  if (motor === "spot") {
    // Spot só long → bull_ai (ai puro também é válido, mas bull_ai tem TP maior e é a persona long).
    return [EST_BULL_AI];
  }
  // perp1x: prefere agressivo (millionaire) e cai pra ai se não sustentar.
  if (perfil === "conservador") return [EST_AI];
  return [EST_MILLIONAIRE, EST_AI];
}

function calcularSetup(input: SetupInput, est: EstDef, hedgeAlvo: boolean): SetupResult | null {
  const capital = input.capitalUsd;
  const faixa = faixaMoedas(capital);
  const avisos: string[] = [];

  // Multiplicador de grade cheia (soma dos volumes por camada) — mesma matemática do engine.
  const gradeSum = montarGrade({ firstOrderUsd: 1, estrategia: est }).totalUsd;
  const hedgeMul = hedgeAlvo ? 2 : 1;

  // Tenta do máximo pro mínimo de moedas até fechar em 40%.
  // Deixa cair abaixo do faixa.min como último recurso (registra aviso).
  for (let n = faixa.max; n >= 1; n--) {
    const simbolos = CATALOGO_POR_LIQUIDEZ.slice(0, n);
    if (simbolos.length < n) break;

    // FO alvo CT2u × orçamento derivado do 40% × teto $100.
    const foAlvoCt2u = (capital * 0.08) / n;
    const budgetPorMoeda = (capital * MAX_GRID_PCT) / (n * hedgeMul);
    const foMaxPor40 = budgetPorMoeda / gradeSum;
    const foTeto = Math.min(foAlvoCt2u, foMaxPor40, 100);

    let algumInviavel = false;
    const fos = simbolos.map((s) => {
      const piso = minOrderFor(s);
      if (foTeto < piso) { algumInviavel = true; return piso; }
      return foTeto;
    });
    if (algumInviavel) continue; // FO forçado abaixo do piso — reduzir N (mais capital por moeda).

    const custoTotal = fos.reduce((acc, fo) => acc + custoGradeMoeda(fo, est, hedgeAlvo), 0);
    const pct = (custoTotal / capital) * 100;

    if (pct <= MAX_GRID_PCT * 100 + 0.01) {
      if (n < faixa.min) avisos.push(`operando com ${n} moeda(s) — abaixo do ideal (${faixa.min}) para este capital.`);
      const equityGuardPct = 70;
      const perdaMaxAteGuardUsd = capital * (1 - equityGuardPct / 100); // ex: cap 1000 → $300

      const moedas: SetupResultCoin[] = simbolos.map((s, i) => {
        let sl = Math.round(fos[i] * 40 * 100) / 100;
        // Conflito: se o SL da moeda for >= perda que faz o equity guard disparar,
        // ele nunca executa. Clampa a 0.8× esse limite para setups com 1-2 moedas
        // (onde uma moeda ~= o portfólio inteiro).
        if (sl >= perdaMaxAteGuardUsd && simbolos.length <= 2) {
          sl = Math.round(0.8 * perdaMaxAteGuardUsd * 100) / 100;
        }
        return {
          symbol: s,
          firstOrderUsd: Math.round(fos[i] * 100) / 100,
          stopLossUsd: sl,
        };
      });

      // Aviso agregado: alguma moeda com SL ainda >= perda-até-guard.
      const shadowed = moedas.filter((m) => m.stopLossUsd >= perdaMaxAteGuardUsd);
      if (shadowed.length > 0) {
        avisos.push(
          `SL de ${shadowed.length} moeda(s) nunca dispara — equity guard age antes em -$${perdaMaxAteGuardUsd.toFixed(0)} (cap × ${100 - equityGuardPct}%). Reduza SL manualmente ou aumente equity guard.`,
        );
      } else if (moedas.some((m) => m.stopLossUsd < Math.round(fos[moedas.indexOf(m)] * 40 * 100) / 100)) {
        avisos.push(
          `SL clampado para 0.8× perda até equity guard ($${(0.8 * perdaMaxAteGuardUsd).toFixed(0)}) — setup com poucas moedas.`,
        );
      }

      return {
        valido: true,
        estrategia: est.key,
        hedge: hedgeAlvo,
        motor: input.motor,
        moedas,
        custoGradeTotal: Math.round(custoTotal * 100) / 100,
        pctCapitalEmGrade: Math.round(pct * 10) / 10,
        margemLivre: Math.round((capital - custoTotal) * 100) / 100,
        guards: { equityGuardPct, profitGuardPct: 130, perdaDiaPct: faixa.perdaDiaPct },
        avisos,
      };
    }
  }
  return null;
}

export function gerarSetup(input: SetupInput): SetupResult {
  const capital = Number(input.capitalUsd);
  const motor = input.motor;
  const perfil: PerfilRisco = input.perfilRisco ?? "auto";
  const avisos: string[] = [];

  if (!Number.isFinite(capital) || capital <= 0) {
    return invalido("capital inválido", motor);
  }

  // Piso mínimo global: menor piso entre as candidatas em modo solo.
  const cands = candidatas(motor, perfil);
  const pisoAbsoluto = motor === "spot"
    ? pisoCapitalPorMoeda(EST_BULL_AI, false)
    : pisoCapitalPorMoeda(EST_AI, false);
  if (capital < pisoAbsoluto) {
    return invalido(`capital abaixo do piso mínimo ($${Math.ceil(pisoAbsoluto)})`, motor);
  }

  for (const est of cands) {
    // Motor perp1x: tenta hedge, cai pra solo.
    const podeHedge = motor === "perp1x" && est.lados === "long+short";
    if (podeHedge) {
      const r = calcularSetup(input, est, true);
      if (r) return r;
    }
    const rSolo = calcularSetup(input, est, false);
    if (rSolo) {
      if (podeHedge) rSolo.avisos.push("hedge indisponível para este capital — usando solo (só long).");
      if (cands.length > 1 && est.key !== cands[0].key) {
        rSolo.avisos.push(`${cands[0].key} indisponível para este capital — usando ${est.key}.`);
      }
      return rSolo;
    } else if (cands.length > 1 && est.key === cands[0].key) {
      avisos.push(`${est.key} exige >= $${Math.ceil(pisoCapitalPorMoeda(est, false))}/moeda — caindo pra próxima.`);
    }
  }

  return invalido("nenhuma estratégia coube em 40% do capital", motor);
}

function invalido(motivo: string, motor: Motor): SetupResult {
  return {
    valido: false,
    motivoInvalido: motivo,
    estrategia: motor === "spot" ? "bull_ai" : "ai",
    hedge: false,
    motor,
    moedas: [],
    custoGradeTotal: 0,
    pctCapitalEmGrade: 0,
    margemLivre: 0,
    guards: { equityGuardPct: 70, profitGuardPct: 130, perdaDiaPct: 7 },
    avisos: [],
  };
}

// Export das defs de estratégia para consumidores (backtest UI etc).
export const SAVISETUP_ESTRATEGIAS = { ai: EST_AI, bull_ai: EST_BULL_AI, millionaire: EST_MILLIONAIRE };
