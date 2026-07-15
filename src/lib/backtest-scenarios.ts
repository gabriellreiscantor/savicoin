// Cenários de catástrofe do mercado cripto, normalizados para simulação.
// Cada cenário é uma série de multiplicadores de preço (start = 1.0) por candle.
// O candle é 1h — dá pra rodar days de crise inteira sem explodir memória.
// Os movimentos são baseados em BTC historicamente; para altcoins o simulador
// aplica um beta > 1 (altcoins caem/sobem mais que BTC). Ver backtest-engine.ts.

export type Scenario = {
  key: string;
  nome: string;
  data: string; // data histórica no mundo real
  descricao: string;
  candlesPerDay: number; // 24 = candle horário
  // Cada entrada é o preço normalizado (1.0 = preço no início do cenário).
  precos: number[];
  // Beta pra altcoins (quanto elas amplificam o movimento do BTC). 1.0 = igual.
  altBeta: number;
  // Direção dominante — só pra ilustrar no card.
  direcao: "queda" | "alta" | "chicote";
};

// Gera uma série que interpola linearmente entre âncoras (candle → multiplicador).
// Usado pros cenários históricos onde a gente só tem os pontos-chave.
function interpolar(ancoras: [number, number][], totalCandles: number): number[] {
  ancoras.sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  for (let i = 0; i < totalCandles; i++) {
    // Encontra o par de âncoras que envolve i
    let a = ancoras[0];
    let b = ancoras[ancoras.length - 1];
    for (let k = 0; k < ancoras.length - 1; k++) {
      if (i >= ancoras[k][0] && i <= ancoras[k + 1][0]) {
        a = ancoras[k];
        b = ancoras[k + 1];
        break;
      }
    }
    if (a[0] === b[0]) out.push(a[1]);
    else {
      const t = (i - a[0]) / (b[0] - a[0]);
      out.push(a[1] + (b[1] - a[1]) * t);
    }
  }
  return out;
}

// Adiciona ruído aleatório determinístico (mesma seed → mesmo output).
function comRuido(serie: number[], amplitude: number, seed = 42): number[] {
  let s = seed;
  return serie.map((p) => {
    s = (s * 9301 + 49297) % 233280;
    const noise = ((s / 233280) - 0.5) * 2 * amplitude;
    return p * (1 + noise);
  });
}

export const SCENARIOS: Scenario[] = [
  {
    key: "covid-2020",
    nome: "COVID Crash — Março 2020",
    data: "12–16/03/2020",
    descricao: "BTC saiu de $7.900 e foi a $3.850 em 24h (−50%). Pânico geral com o COVID, liquidez sumiu do mercado. Bounce a $5.300 em 3 dias. É o cenário mais brutal de queda correlacionada da história recente.",
    candlesPerDay: 24,
    altBeta: 1.4,
    direcao: "queda",
    precos: comRuido(interpolar([
      [0, 1.0],
      [12, 0.85],  // primeiros sinais
      [24, 0.55],  // fundo — capitulação
      [30, 0.50],  // wick
      [48, 0.62],
      [72, 0.67],  // bounce
      [96, 0.72],
    ], 96), 0.008, 42),
  },
  {
    key: "china-ban-2021",
    nome: "China Ban — Maio 2021",
    data: "19/05/2021",
    descricao: "China proibiu mineração. BTC de $43k pra $30k num dia (−30%). Foi cascata de liquidações de long alavancados; short bombou. Recuperou pros $37k em 2 dias.",
    candlesPerDay: 24,
    altBeta: 1.5,
    direcao: "queda",
    precos: comRuido(interpolar([
      [0, 1.0],
      [8, 0.92],
      [16, 0.72],
      [20, 0.70],
      [24, 0.75],
      [48, 0.82],
      [72, 0.86],
    ], 72), 0.01, 88),
  },
  {
    key: "luna-2022",
    nome: "LUNA/UST Collapse — Maio 2022",
    data: "09–13/05/2022",
    descricao: "UST perdeu o peg e arrastou o mercado. BTC de $34k a $26k em 4 dias (−24%). Foi um sangramento lento com wicks brutais — safeties enchem, aí vem mais queda.",
    candlesPerDay: 24,
    altBeta: 1.6,
    direcao: "queda",
    precos: comRuido(interpolar([
      [0, 1.0],
      [24, 0.94],
      [48, 0.86],
      [72, 0.80],
      [96, 0.76],
      [120, 0.74],
    ], 120), 0.012, 121),
  },
  {
    key: "ftx-2022",
    nome: "FTX Collapse — Novembro 2022",
    data: "08–10/11/2022",
    descricao: "FTX travou saques. BTC de $20k pra $15.5k em 48h (−22%). Vela de pânico, wicks agressivos e liquidação forçada de books inteiros.",
    candlesPerDay: 24,
    altBeta: 1.55,
    direcao: "queda",
    precos: comRuido(interpolar([
      [0, 1.0],
      [12, 0.94],
      [24, 0.82],
      [30, 0.78],
      [40, 0.83],
      [48, 0.80],
      [72, 0.82],
    ], 72), 0.014, 42),
  },
  {
    key: "flash-crash-2024",
    nome: "Flash Crash — Agosto 2024",
    data: "05/08/2024",
    descricao: "BTC caiu de $61k pra $49k em horas (−19%) junto com o mercado japonês despencando (carry trade do iene). Recuperação rápida em dias — chicote ideal pra estopar shorts DEPOIS de estopar longs.",
    candlesPerDay: 24,
    altBeta: 1.5,
    direcao: "chicote",
    precos: comRuido(interpolar([
      [0, 1.0],
      [4, 0.96],
      [8, 0.85],
      [10, 0.80],
      [12, 0.83],
      [24, 0.88],
      [48, 0.94],
      [72, 0.98],
    ], 72), 0.011, 7),
  },
  {
    key: "pump-alt-season",
    nome: "Pump Explosivo — Alt Season",
    data: "cenário sintético",
    descricao: "Cenário oposto: rally violento. Preço +45% em 24h, +70% em 3 dias. Se a persona é hedge (long + short), o short apanha feio nesse tipo de movimento. Serve pra estressar o lado short.",
    candlesPerDay: 24,
    altBeta: 1.7,
    direcao: "alta",
    precos: comRuido(interpolar([
      [0, 1.0],
      [12, 1.20],
      [24, 1.45],
      [48, 1.60],
      [72, 1.70],
    ], 72), 0.01, 99),
  },
  {
    key: "chicote-brutal",
    nome: "Chicote Brutal — Cenário sintético",
    data: "cenário sintético",
    descricao: "Movimento pior possível pro hedge: dumpa 25%, recupera tudo e explode +25% em cima. Estopa long na descida e short na subida — o pior dos dois mundos.",
    candlesPerDay: 24,
    altBeta: 1.5,
    direcao: "chicote",
    precos: comRuido(interpolar([
      [0, 1.0],
      [12, 0.85],
      [24, 0.75],
      [36, 0.88],
      [48, 1.05],
      [60, 1.20],
      [72, 1.25],
    ], 72), 0.012, 13),
  },
];

export function getScenario(key: string): Scenario | null {
  return SCENARIOS.find((s) => s.key === key) ?? null;
}
