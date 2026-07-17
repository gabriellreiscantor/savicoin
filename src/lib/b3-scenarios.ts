// Cenários de backtest B3 — dados REAIS do IBOV (Yahoo Finance ^BVSP) mais
// cenários sintéticos por âncoras pros stresses onde o Yahoo não capta o
// intraday (circuit breakers, leilão de abertura).
//
// A grande diferença pro backtest cripto: BOLSA FECHA. Cada barra diária vira
// N candles intraday, e ENTRE dias existe um GAP que o engine trata como salto
// instantâneo sem oportunidade de fill nas camadas intermediárias da grade.
// Dias de circuit breaker (queda >=10% do fechamento anterior) marcam os
// últimos candles como "não-fillable" — o engine congela ordens.
//
// Motor 3 exploratório. Não toca em produção.

import ibovDaily from "./b3-data/ibov-daily.json";
import ibovHourly from "./b3-data/bvsp-1h.json";

export type DailyBar = { t: number; o: number; h: number; l: number; c: number };

export type IntradayCandle = {
  timestamp: number;
  price: number;
  isDayOpen: boolean; // primeiro candle do dia → GAP contra o candle anterior
  gapFromPrev: number; // (price - precoAnterior) / precoAnterior, só != 0 se isDayOpen
  circuitBreaker: boolean; // congelamento total: nenhuma ordem executa
};

export type B3Scenario = {
  key: string;
  nome: string;
  data: string;
  descricao: string;
  candlesPerDay: number; // após expansão intraday
  candles: IntradayCandle[];
  precoInicial: number; // referência pro engine calcular "% do capital"
  direcao: "queda" | "alta" | "chicote" | "lateral";
};

// Expande OHLC diário em N candles intraday deterministicamente.
// Regra: se close>=open (dia de alta), o caminho visita LOW primeiro, depois HIGH,
// depois CLOSE. Se close<open, visita HIGH primeiro (fake rally), depois LOW,
// depois CLOSE. Captura wicks pra SOs e stops dispararem realisticamente.
// N=6 → [O, mid1, extremo1, mid2, extremo2, C].
function expandirDia(bar: DailyBar, prevClose: number | null, N = 6): {
  candles: IntradayCandle[];
  gapPct: number;
  cbTriggered: boolean;
} {
  const bull = bar.c >= bar.o;
  const [primeiroExtremo, segundoExtremo] = bull ? [bar.l, bar.h] : [bar.h, bar.l];
  // Detecta circuit breaker: queda >=10% do fechamento anterior.
  const cbTriggered =
    prevClose !== null && (prevClose - bar.l) / prevClose >= 0.10;
  const gapPct = prevClose === null ? 0 : (bar.o - prevClose) / prevClose;

  // Path de 6 pontos: O → mid → extremo1 → mid → extremo2 → C
  const path: number[] = [
    bar.o,
    (bar.o + primeiroExtremo) / 2,
    primeiroExtremo,
    (primeiroExtremo + segundoExtremo) / 2,
    segundoExtremo,
    bar.c,
  ];
  const stepSec = (18 - 9) * 3600 / (N - 1); // 9h→18h dividido em N-1 passos
  const cbFreezeStart = cbTriggered ? Math.max(2, N - 2) : N; // últimos 2 candles congelados
  return {
    candles: path.slice(0, N).map((price, i) => ({
      timestamp: bar.t + Math.round(i * stepSec),
      price,
      isDayOpen: i === 0,
      gapFromPrev: i === 0 ? gapPct : 0,
      circuitBreaker: i >= cbFreezeStart,
    })),
    gapPct,
    cbTriggered,
  };
}

function fromDaily(
  bars: DailyBar[],
  nome: string,
  key: string,
  data: string,
  descricao: string,
  direcao: B3Scenario["direcao"],
  N = 6,
): B3Scenario {
  const candles: IntradayCandle[] = [];
  let prevClose: number | null = null;
  for (const bar of bars) {
    const exp = expandirDia(bar, prevClose, N);
    candles.push(...exp.candles);
    prevClose = bar.c;
  }
  return {
    key,
    nome,
    data,
    descricao,
    candlesPerDay: N,
    candles,
    precoInicial: bars[0]?.o ?? 100000,
    direcao,
  };
}

// ==== Cenários REAIS do Yahoo (gaps naturais preservados) ====
const daily = ibovDaily as {
  covid_2020: DailyBar[];
  eleicoes_2022: DailyBar[];
  baseline_2y: DailyBar[];
  lateral_recente: DailyBar[];
};

const SCENARIOS_REAIS: B3Scenario[] = [
  fromDaily(
    daily.covid_2020,
    "COVID Crash IBOV — Fev–Abr/2020",
    "covid-ibov-2020",
    "17/02/2020 → 29/04/2020",
    "IBOV caiu de 116k para 63k em 5 semanas (−46%). Múltiplos circuit breakers (12/03: −10% + −15%, 16/03: −10%, 18/03: −10%). Gaps de abertura brutais: 12/03 abriu −8% sobre o fechamento anterior. Cenário definitivo pra testar se grid sobrevive em bolsa fechada.",
    "queda",
  ),
  fromDaily(
    daily.eleicoes_2022,
    "Eleições 2022 — Set–Nov/2022",
    "eleicoes-ibov-2022",
    "01/09/2022 → 15/11/2022",
    "Volatilidade eleitoral: dias de +4%/−4% seguidos, especialmente pós 1º turno (03/10) e pós 2º turno (31/10). Chicote clássico pra estopar hedge dos dois lados.",
    "chicote",
  ),
  fromDaily(
    daily.baseline_2y,
    "Baseline 1 ano — 2024 (diário)",
    "baseline-ibov-diario",
    "01/11/2023 → 14/11/2024",
    "Base recente com granularidade diária expandida em 6 candles determinísticos. Serve pra comparar contra a versão 1h real.",
    "lateral",
  ),
  fromDaily(
    daily.lateral_recente,
    "Lateral Calmo — 60 pregões (diário)",
    "lateral-ibov-diario",
    "últimos 60 pregões",
    "Sub-janela do baseline expandida a partir de OHLC diário. Referência pra medir o artefato de granularidade.",
    "lateral",
  ),
];

// ==== Cenários com klines 1h REAIS do Yahoo (Rodada 2) ====
// A diferença crítica: cada barra é uma hora efetiva de pregão, com wicks e
// oscilações que o expandir determinístico apaga. Se o grid rende no 1h real
// mas apanha no diário-expandido, a granularidade estava mascarando o sinal.
const hourly = ibovHourly as { baseline_1h: DailyBar[]; lateral_1h: DailyBar[] };

function fromHourly(
  bars: DailyBar[],
  nome: string,
  key: string,
  data: string,
  descricao: string,
  direcao: B3Scenario["direcao"],
): B3Scenario {
  // Estima candles/dia observando o timestamp: agrupa por data local BR e usa a média.
  const perDay = new Map<string, number>();
  for (const b of bars) {
    const day = new Date(b.t * 1000).toISOString().slice(0, 10);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  const candlesPerDay = Math.max(1, Math.round([...perDay.values()].reduce((a, b) => a + b, 0) / perDay.size));

  const candles: IntradayCandle[] = [];
  let prevDay: string | null = null;
  let prevDayClose: number | null = null;
  let closeOfCurrentDay = 0;
  let currentDay: string | null = null;
  let currentDayLow = Infinity;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const day = new Date(b.t * 1000).toISOString().slice(0, 10);
    const isOpen = day !== currentDay;
    if (isOpen) {
      if (currentDay !== null) {
        prevDay = currentDay;
        prevDayClose = closeOfCurrentDay;
      }
      currentDay = day;
      currentDayLow = b.l;
    } else {
      currentDayLow = Math.min(currentDayLow, b.l);
    }
    closeOfCurrentDay = b.c;

    const gapPct = isOpen && prevDayClose !== null ? (b.o - prevDayClose) / prevDayClose : 0;
    // Circuit breaker: intraday low <= -10% do fechamento do dia anterior.
    const cb = prevDayClose !== null && (prevDayClose - b.l) / prevDayClose >= 0.10;
    candles.push({
      timestamp: b.t,
      price: b.c, // usamos close da hora como preço de referência do candle
      isDayOpen: isOpen,
      gapFromPrev: gapPct,
      circuitBreaker: cb,
    });
    void prevDay;
  }
  return {
    key,
    nome,
    data,
    descricao,
    candlesPerDay,
    candles,
    precoInicial: bars[0]?.o ?? 100000,
    direcao,
  };
}

const SCENARIOS_1H: B3Scenario[] = [
  fromHourly(
    hourly.baseline_1h,
    "Baseline 1 ano — 1h real",
    "baseline-ibov-1h",
    "últimos ~260 pregões",
    "260 pregões (~1 ano) com klines 1h reais do Yahoo. Preserva os wicks intraday que o dia-expandido apaga.",
    "lateral",
  ),
  fromHourly(
    hourly.lateral_1h,
    "Lateral Calmo — 60 pregões 1h real",
    "lateral-ibov-1h",
    "últimos 60 pregões",
    "60 pregões recentes em granularidade horária real. Teste-chave da hipótese 'lateral perdedor é artefato de granularidade'.",
    "lateral",
  ),
];

// ==== Cenário SINTÉTICO com âncoras de stress extremo ====
// Modela o dia 18/03/2020: abertura em gap violento + segundo circuit breaker
// intraday + recuperação parcial. Yahoo capta o fechamento do dia mas suaviza
// os freezes de 30min — este cenário força o pior caso.
function stressCircuitBreakerDia(): B3Scenario {
  // 4 dias sintéticos de intraday hostil:
  // dia 1: normal, close 100k
  // dia 2: gap open -8%, cai mais, CB1 (-10% do dia anterior) → freeze
  // dia 3: gap open -5%, recupera, CB2 (-13% acumulado) → freeze
  // dia 4: gap open +6%, chicote pro short
  const N = 6;
  const dias: DailyBar[] = [
    { t: 0,      o: 100000, h: 101000, l: 99000, c: 100000 }, // baseline
    { t: 86400,  o: 92000,  h: 92500,  l: 88000, c: 89000  }, // gap -8, cai a -12%
    { t: 172800, o: 84550,  h: 90000,  l: 82000, c: 87500  }, // gap -5, recupera
    { t: 259200, o: 92750,  h: 95000,  l: 92000, c: 94000  }, // gap +6 chicote
  ];
  return fromDaily(
    dias,
    "Circuit Breaker Sintético — pior caso",
    "cb-sintetico",
    "cenário sintético",
    "4 dias com gaps de abertura violentos (−8%, −5%, +6%), dois circuit breakers e chicote final. Reproduz o pior de 12/03 e 18/03/2020. Os freezes deixam ordens pendentes SEM fill — se o grid depende de camadas médias pra puxar o preço médio, ele apanha aqui.",
    "chicote",
    N,
  );
}

// ==== Rodada 3: cenários WDO (USDBRL 1h Yahoo) + BIT (BTC-USD 1h com máscara B3) ====
import wdoBitData from "./b3-data/wdo-bit-1h.json";

const wb = wdoBitData as {
  usdbrl_1h_b3masked: DailyBar[];
  usdbrl_1h_b3masked_lateral: DailyBar[];
  usdbrl_1h_b3masked_stress: DailyBar[];
  btcusd_1h_24_7_baseline: DailyBar[];
  btcusd_1h_b3masked_baseline: DailyBar[];
  btcusd_1h_24_7_crash: DailyBar[];
  btcusd_1h_b3masked_crash: DailyBar[];
};

const SCENARIOS_V3: B3Scenario[] = [
  fromHourly(wb.usdbrl_1h_b3masked, "WDO Baseline 1 ano — USDBRL 1h (B3 mask)", "wdo-baseline-1h", "últimos ~260 pregões", "USDBRL 1h Yahoo mascarado à sessão B3 (12h-21h UTC).", "lateral"),
  fromHourly(wb.usdbrl_1h_b3masked_lateral, "WDO Lateral 60d — USDBRL 1h (B3 mask)", "wdo-lateral-1h", "últimos 60 pregões", "Sub-janela lateral do USDBRL 1h em horário B3.", "lateral"),
  fromHourly(wb.usdbrl_1h_b3masked_stress, "WDO Stress — maior janela de queda 120h", "wdo-stress-1h", "janela de maior drawdown", "Pior janela contínua de USDBRL na amostra (~180 barras).", "queda"),
  fromHourly(wb.btcusd_1h_24_7_baseline, "BIT Baseline 24/7 — BTC-USD 1h sem máscara", "bit-baseline-24-7", "últimos ~260 dias 24/7", "Controle: BTC 24/7 sem máscara B3.", "lateral"),
  fromHourly(wb.btcusd_1h_b3masked_baseline, "BIT Baseline B3 — BTC-USD 1h com máscara sessão", "bit-baseline-b3", "últimos ~260 pregões B3", "BTC-USD filtrado ao horário B3 (9h-18h BR): fora do pregão vira gap na próxima abertura.", "lateral"),
  fromHourly(wb.btcusd_1h_24_7_crash, "BIT Crash 24/7 — pior janela BTC", "bit-crash-24-7", "janela do maior drawdown de 168h", "BTC no pior stretch de 168h 24/7 (~-29%).", "queda"),
  fromHourly(wb.btcusd_1h_b3masked_crash, "BIT Crash B3-masked — mesmo choque em janela B3", "bit-crash-b3", "mesma janela filtrada ao pregão", "Mesmo choque, mas o bot só age em horário B3. Delta mede o custo do fechamento noturno.", "queda"),
];

export const B3_SCENARIOS: B3Scenario[] = [
  stressCircuitBreakerDia(),
  ...SCENARIOS_REAIS,
  ...SCENARIOS_1H,
  ...SCENARIOS_V3,
];

export function getB3Scenario(key: string): B3Scenario | null {
  return B3_SCENARIOS.find((s) => s.key === key) ?? null;
}
