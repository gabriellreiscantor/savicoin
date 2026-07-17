// Playbooks — presets curados por faixa de capital. Cada um vira um atalho
// para o wizard SaviSetup (/new) pré-preenchido com {capital, perfil}. Nenhum
// número aqui vira config direta: gerarSetup() do savisetup.ts é fonte única.
//
// A versão antiga carregava valores fixos de tabelas CoinTech2u 2023 (1ª ordem,
// leverage, SL por moeda) e escalava por regra de 3, atropelando montarGrade e
// o SaviSetup. Foi apagada — playbook agora é rótulo + faixa + perfil.

import type { PerfilRisco } from "./savisetup";

export type Playbook = {
  key: string;             // P1..P6
  ordem: number;
  nome: string;
  faixa_label: string;     // "$100 a $150"
  faixa_min: number;
  faixa_max: number;
  capital_default: number; // valor sugerido dentro da faixa
  perfil: PerfilRisco;     // seguro | medio | ousado
  perfil_tone: "safe" | "moderate" | "warm" | "hot";
  racional: string;
  destaque: string;        // 1 linha curta pra topo do card
};

export const PLAYBOOKS: Playbook[] = [
  {
    key: "P1", ordem: 1,
    nome: "Primeiro passo",
    faixa_label: "$100 a $150",
    faixa_min: 100, faixa_max: 150, capital_default: 120,
    perfil: "seguro", perfil_tone: "safe",
    racional: "Uma moeda barata e líquida, alavanca baixa. Objetivo é aprender o comportamento do robô, não renda — capital pequeno tem pouca margem de manobra.",
    destaque: "aprendizado — 1 moeda, lev 2x",
  },
  {
    key: "P2", ordem: 2,
    nome: "Sobrevivência",
    faixa_label: "$180 a $300",
    faixa_min: 180, faixa_max: 300, capital_default: 200,
    perfil: "seguro", perfil_tone: "safe",
    racional: "Duas moedas cheap-tier ($10 HL). Grade cabe com folga na regra 40/60 do SaviSetup.",
    destaque: "conservador — 2 moedas, AI, lev 2x",
  },
  {
    key: "P3", ordem: 3,
    nome: "Base",
    faixa_label: "$400 a $700",
    faixa_min: 400, faixa_max: 700, capital_default: 500,
    perfil: "medio", perfil_tone: "moderate",
    racional: "Faixa validada no backtest de crashes: estratégia AI a 3x sobreviveu FTX/COVID/mai-21 com corte automático em ~30%.",
    destaque: "equilibrado — AI, lev 3x, WR ~81%",
  },
  {
    key: "P4", ordem: 4,
    nome: "Ampliada",
    faixa_label: "$800 a $1.200",
    faixa_min: 800, faixa_max: 1200, capital_default: 1000,
    perfil: "medio", perfil_tone: "moderate",
    racional: "Capital comporta mais moedas — mais ciclos com o mesmo risco relativo. Hyperliquid é one-way, então nada de hedge simultâneo: o filtro de tendência do robô decide long ou short a cada ciclo.",
    destaque: "escala — AI, mais moedas",
  },
  {
    key: "P5", ordem: 5,
    nome: "Setup 10",
    faixa_label: "$1.400 a $2.500",
    faixa_min: 1400, faixa_max: 2500, capital_default: 1500,
    perfil: "medio", perfil_tone: "moderate",
    racional: "Diversificação máxima do catálogo de liquidez. Rende em % — o dólar escala com a banca, sem pressa.",
    destaque: "diversificado — ~8 moedas",
  },
  {
    key: "P6", ordem: 6,
    nome: "Ousado (Millionaire)",
    faixa_label: "$3.000+",
    faixa_min: 3000, faixa_max: 999999, capital_default: 3000,
    perfil: "ousado", perfil_tone: "hot",
    racional: "Perfil ousado libera estratégia Millionaire — camadas dobrando, cobra ~$1.6k/moeda de reserva. Backtest 3x REPROVADO até em lateral: use com cautela e capital robusto.",
    destaque: "agressivo — Millionaire, ⚠ risco alto",
  },
];

export function findPlaybookForCapital(cap: number): Playbook | null {
  if (cap <= 0) return null;
  return PLAYBOOKS.find((p) => cap >= p.faixa_min && cap <= p.faixa_max) ?? null;
}

export function perfilColor(tone: Playbook["perfil_tone"]): string {
  switch (tone) {
    case "safe":     return "#7A8FA8";
    case "moderate": return "#C9A45C";
    case "warm":     return "#D68A4B";
    case "hot":      return "#B6553A";
  }
}

// Chave usada pra transportar prefill do /estrategias → /new via sessionStorage.
export const PREFILL_KEY = "savi_setup_prefill_v1";
export type Prefill = { capital: number; perfil: PerfilRisco; origem?: string };
