// Catálogo de instrumentos multi-mercado. Espelha public.instrumentos, mas
// hard-coded aqui pra ser utilizável offline (script CLI, backtest, docs)
// sem precisar de round-trip no banco. Fonte da verdade em produção segue
// sendo a tabela — este arquivo é o mínimo pro Motor 3 explorar.
//
// AVISO: Motor 3 é fase exploratória, atrás da flag internal_config.b3_enabled.
// Não usar em nenhum fluxo cripto de produção.

export type Mercado = "crypto" | "b3";

export type Instrumento = {
  mercado: Mercado;
  symbol: string;
  nome: string;
  tick_size: number;
  valor_por_ponto: number; // BRL por ponto (B3) ou 1 (cripto — notional é USD)
  tamanho_min_lote: number; // 1 contrato B3, ou 1 unidade contínua cripto
  lote_incremento: number; // 1 = INTEIRO (B3), fração livre (cripto)
  margem_por_lote_estimada: number; // BRL/contrato (day-trade WIN ~R$250)
  horario_abertura: string; // 'HH:MM' local
  horario_fechamento: string;
  timezone: string;
  moeda: "BRL" | "USD";
};

export const INSTRUMENTOS: Record<string, Instrumento> = {
  WIN: {
    mercado: "b3",
    symbol: "WIN",
    nome: "Mini Índice Bovespa Futuro",
    tick_size: 5,
    valor_por_ponto: 0.20,
    tamanho_min_lote: 1,
    lote_incremento: 1,
    margem_por_lote_estimada: 250,
    horario_abertura: "09:00",
    horario_fechamento: "18:00",
    timezone: "America/Sao_Paulo",
    moeda: "BRL",
  },
  WDO: {
    mercado: "b3",
    symbol: "WDO",
    nome: "Mini Dólar Futuro",
    tick_size: 0.5,
    valor_por_ponto: 10,
    tamanho_min_lote: 1,
    lote_incremento: 1,
    margem_por_lote_estimada: 350,
    horario_abertura: "09:00",
    horario_fechamento: "18:00",
    timezone: "America/Sao_Paulo",
    moeda: "BRL",
  },
  // BIT — Futuro de Bitcoin B3. Contrato de 0.1 BTC, cotado em USD/BTC com
  // liquidação em BRL via referência CME BRR × PTAX. Simplificação exploratória:
  // preço em USD e valor_por_ponto aproximado em BRL/USD (0.1 BTC × ~R$5.10 ≈
  // R$0.51 por dólar de variação de BTC). Margem retail típica ~R$2500. Liquidez
  // historicamente baixa (~centenas de contratos/dia) — risco de execução real
  // documentado no relatório, não modelado no backtest.
  BIT: {
    mercado: "b3",
    symbol: "BIT",
    nome: "Futuro de Bitcoin B3 (0.1 BTC)",
    tick_size: 5,
    valor_por_ponto: 0.51,
    tamanho_min_lote: 1,
    lote_incremento: 1,
    margem_por_lote_estimada: 2500,
    horario_abertura: "09:00",
    horario_fechamento: "18:00",
    timezone: "America/Sao_Paulo",
    moeda: "BRL",
  },
};

export function getInstrumento(symbol: string): Instrumento | null {
  return INSTRUMENTOS[symbol] ?? null;
}
