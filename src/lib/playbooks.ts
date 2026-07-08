// Playbooks — biblioteca de estratégias por faixa de capital.
// Derivados de tabelas públicas da comunidade CoinTech2u (Millionaire Strategy),
// adaptados: alavancagem reduzida de 10-20x para 2-3x e stop loss proporcional à grade.

import { minOrderFor } from "./validators";


export type CoinRow = {
  symbol: string;
  estrategia: "ai" | "bull_ai" | "millionaire" | "multiplication";
  estrategia_label: string;
  posicao: "long" | "long+short";
  posicao_label: string;
  first_order_long_usd: number;
  first_order_short_usd: number;
  alavancagem: number;
  sl_usd: number;
};

export type PlaybookSub = {
  sub_key: string;         // portfólio distinto (para P6: "A" e "B")
  sub_label: string;
  capital_usd: number;
  hedge_mode: boolean;
  camadas: number;
  pior_caso_usd: number;
  coins: CoinRow[];
  // Guards em USD absoluto (relativos ao capital do sub).
  cut_loss_usd: number;
  meta_saque_usd: number;
  perda_dia_usd: number;
  // Modo base (para config_modos progressão de volume, tp, gatilho).
  modo_base: "ai" | "bull_ai" | "millionaire" | "multiplication";
};

export type Playbook = {
  key: string;             // P1..P6
  ordem: number;
  nome: string;
  faixa_label: string;     // "$100 a $150"
  faixa_min: number;
  faixa_max: number;
  perfil: string;
  perfil_tone: "safe" | "moderate" | "warm" | "hot";
  racional: string;
  subs: PlaybookSub[];     // 1 sub, exceto P6 (2 subs)
};

const c = (
  symbol: string,
  estrategia: CoinRow["estrategia"],
  estrategia_label: string,
  posicao: CoinRow["posicao"],
  posicao_label: string,
  first_order_long_usd: number,
  first_order_short_usd: number,
  alavancagem: number,
  sl_usd: number,
): CoinRow => ({
  symbol, estrategia, estrategia_label, posicao, posicao_label,
  first_order_long_usd, first_order_short_usd, alavancagem, sl_usd,
});

export const PLAYBOOKS: Playbook[] = [
  {
    key: "P1", ordem: 1,
    nome: "Primeiro passo",
    faixa_label: "$100 a $150",
    faixa_min: 100, faixa_max: 150,
    perfil: "mínimo viável", perfil_tone: "safe",
    racional: "Uma moeda só, sem hedge. Objetivo é aprender o comportamento do robô, não renda.",
    subs: [{
      sub_key: "único", sub_label: "portfólio único",
      capital_usd: 120, hedge_mode: false, camadas: 4, pior_caso_usd: 66,
      modo_base: "ai",
      cut_loss_usd: 84,   // 70% de 120
      meta_saque_usd: 150, // +25%
      perda_dia_usd: 10,
      coins: [c("DOGEUSDT", "ai", "AI", "long", "Só Long", 5, 0, 2, 30)],
    }],
  },
  {
    key: "P2", ordem: 2,
    nome: "Sobrevivência",
    faixa_label: "$180 a $300",
    faixa_min: 180, faixa_max: 300,
    perfil: "conservador", perfil_tone: "safe",
    racional: "Duas moedas baratas e líquidas. Grade cabe com folga no capital.",
    subs: [{
      sub_key: "único", sub_label: "portfólio único",
      capital_usd: 200, hedge_mode: false, camadas: 4, pior_caso_usd: 132,
      modo_base: "ai",
      cut_loss_usd: 140,
      meta_saque_usd: 260,
      perda_dia_usd: 15,
      coins: [
        c("DOGEUSDT", "ai", "AI", "long", "Só Long", 5, 0, 2, 35),
        c("XRPUSDT",  "ai", "AI", "long", "Só Long", 5, 0, 2, 35),
      ],
    }],
  },
  {
    key: "P3", ordem: 3,
    nome: "Base",
    faixa_label: "$400 a $700",
    faixa_min: 400, faixa_max: 700,
    perfil: "moderado", perfil_tone: "moderate",
    racional: "As 5 moedas core da comunidade CoinTech2u, ainda sem hedge. Proporção deles: 1ª ordem ≈ 8% do capital-por-moeda.",
    subs: [{
      sub_key: "único", sub_label: "portfólio único",
      capital_usd: 500, hedge_mode: false, camadas: 5, pior_caso_usd: 330,
      modo_base: "ai",
      cut_loss_usd: 350,
      meta_saque_usd: 650,
      perda_dia_usd: 35,
      coins: [
        c("DOGEUSDT", "ai", "AI", "long", "Só Long", 8, 0, 2, 55),
        c("XRPUSDT",  "ai", "AI", "long", "Só Long", 8, 0, 2, 55),
        c("ADAUSDT",  "ai", "AI", "long", "Só Long", 8, 0, 2, 55),
        c("LINKUSDT", "ai", "AI", "long", "Só Long", 8, 0, 2, 55),
        c("AVAXUSDT", "ai", "AI", "long", "Só Long", 8, 0, 2, 55),
      ],
    }],
  },
  {
    key: "P4", ordem: 4,
    nome: "Hedge inicial",
    faixa_label: "$800 a $1.200",
    faixa_min: 800, faixa_max: 1200,
    perfil: "moderado+", perfil_tone: "moderate",
    racional: "Primeira faixa com hedge mode (long + short simultâneos, como o CoinTech2u roda). Menos moedas porque o hedge dobra o orçamento.",
    subs: [{
      sub_key: "único", sub_label: "portfólio único",
      capital_usd: 1000, hedge_mode: true, camadas: 5, pior_caso_usd: 590,
      modo_base: "ai",
      cut_loss_usd: 700,
      meta_saque_usd: 1300,
      perda_dia_usd: 60,
      coins: [
        c("DOGEUSDT", "ai", "AI", "long+short", "Long e Short", 6, 6, 2, 80),
        c("XRPUSDT",  "ai", "AI", "long+short", "Long e Short", 6, 6, 2, 80),
        c("ADAUSDT",  "ai", "AI", "long+short", "Long e Short", 6, 6, 2, 80),
      ],
    }],
  },
  {
    key: "P5", ordem: 5,
    nome: "Setup 10",
    faixa_label: "$1.400 a $2.500",
    faixa_min: 1400, faixa_max: 2500,
    perfil: "moderado", perfil_tone: "moderate",
    racional: "As 10 principais da tabela clássica CoinTech2u, one-way, proporção original de ~$150/moeda.",
    subs: [{
      sub_key: "único", sub_label: "portfólio único",
      capital_usd: 1500, hedge_mode: false, camadas: 6, pior_caso_usd: 1250,
      modo_base: "ai",
      cut_loss_usd: 1050,
      meta_saque_usd: 1950,
      perda_dia_usd: 90,
      coins: [
        c("DOGEUSDT", "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("SHIBUSDT", "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("XRPUSDT",  "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("ADAUSDT",  "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("SOLUSDT",  "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("DOTUSDT",  "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("LINKUSDT", "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("UNIUSDT",  "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("AVAXUSDT", "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
        c("ATOMUSDT", "ai", "AI", "long", "Só Long", 6, 0, 2, 65),
      ],
    }],
  },
  {
    key: "P6", ordem: 6,
    nome: "Millionaire adaptado",
    faixa_label: "$3.000+",
    faixa_min: 3000, faixa_max: 999999,
    perfil: "agressivo controlado", perfil_tone: "hot",
    racional: "Estrutura da Millionaire original (camadas 2x), dividida em 2 portfólios com sub-contas separadas, como o FAQ deles recomenda. Alavancagem 3x no lugar dos 20x originais — com camadas dobrando, 20x liquida com ~4% de queda.",
    subs: [
      {
        sub_key: "A", sub_label: "portfólio A",
        capital_usd: 1500, hedge_mode: true, camadas: 5, pior_caso_usd: 1100,
        modo_base: "millionaire",
        cut_loss_usd: 1050, meta_saque_usd: 1950, perda_dia_usd: 100,
        coins: [
          c("DOGEUSDT", "millionaire", "Millionaire", "long+short", "Long e Short", 8, 8, 3, 120),
          c("XRPUSDT",  "millionaire", "Millionaire", "long+short", "Long e Short", 8, 8, 3, 120),
          c("ADAUSDT",  "millionaire", "Millionaire", "long+short", "Long e Short", 8, 8, 3, 120),
        ],
      },
      {
        sub_key: "B", sub_label: "portfólio B",
        capital_usd: 1500, hedge_mode: false, camadas: 5, pior_caso_usd: 1050,
        modo_base: "bull_ai",
        cut_loss_usd: 1050, meta_saque_usd: 1950, perda_dia_usd: 100,
        coins: [
          c("SOLUSDT",  "bull_ai", "Bull AI", "long", "Só Long", 10, 0, 3, 130),
          c("LINKUSDT", "bull_ai", "Bull AI", "long", "Só Long", 10, 0, 3, 130),
          c("AVAXUSDT", "bull_ai", "Bull AI", "long", "Só Long", 10, 0, 3, 130),
        ],
      },
    ],
  },
];

/**
 * Escala proporcionalmente as 1ªs ordens conforme o capital digitado divergir
 * da faixa nominal do playbook. Respeita mínimo de $5 por lado.
 */
export function scaleSub(sub: PlaybookSub, userCapital: number): PlaybookSub {
  if (userCapital <= 0 || userCapital === sub.capital_usd) return sub;
  const ratio = userCapital / sub.capital_usd;
  const scaledCoins = sub.coins.map((row) => {
    const floor = Math.max(5, minOrderFor(row.symbol));
    const scale = (v: number) => (v <= 0 ? 0 : Math.max(floor, Math.round(v * ratio)));
    return {
      ...row,
      first_order_long_usd:  scale(row.first_order_long_usd),
      first_order_short_usd: scale(row.first_order_short_usd),
      sl_usd: Math.max(5, Math.round(row.sl_usd * ratio)),
    };
  });
  return {
    ...sub,
    capital_usd: userCapital,
    pior_caso_usd: Math.round(sub.pior_caso_usd * ratio),
    cut_loss_usd: Math.round(sub.cut_loss_usd * ratio),
    meta_saque_usd: Math.round(sub.meta_saque_usd * ratio),
    perda_dia_usd: Math.round(sub.perda_dia_usd * ratio),
    coins: scaledCoins,
  };
}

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
