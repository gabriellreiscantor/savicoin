// ── Tradução de símbolo interno → coin da Hyperliquid ──────────────────────
// TABELA EXPLÍCITA, sem regra genérica. A HL usa prefixo "k" para contratos
// em base 1000 (kSHIB, kPEPE, kBONK…), enquanto o catálogo interno herdou o
// formato da Bybit ("SHIB1000USDT", "1000PEPEUSDT"). Qualquer regra por padrão
// ("1000X → kX") quebraria silenciosamente no primeiro ativo fora do padrão e
// mandaria ordem para o mercado errado. Por isso: mapeamento 1 pra 1, conferido
// no endpoint /info {"type":"meta"} da Hyperliquid (mainnet e testnet).
//
// Última conferência: 2026-07-31.
//   k-prefixados no meta mainnet: kPEPE kSHIB kBONK kLUNC kFLOKI kDOGS kNEIRO
//   k-prefixados no meta testnet: kPEPE kSHIB kBONK kLUNC kDOGS kNEIRO
//
// Símbolo fora desta tabela NÃO é adivinhado: lança SymbolMapError e o executor
// pausa a moeda com mensagem clara (fail-closed, igual ao resto do motor).

export const HL_SYMBOL_MAP: Record<string, string> = {
  // majors / L1
  BTCUSDT: "BTC",
  ETHUSDT: "ETH",
  SOLUSDT: "SOL",
  BNBUSDT: "BNB",
  LTCUSDT: "LTC",
  AVAXUSDT: "AVAX",
  DOTUSDT: "DOT",
  ATOMUSDT: "ATOM",
  NEARUSDT: "NEAR",
  TRXUSDT: "TRX",
  // majors alt
  XRPUSDT: "XRP",
  ADAUSDT: "ADA",
  DOGEUSDT: "DOGE",   // HL lista DOGE "seco" (szDecimals 0) — 1:1, sem fator 1000
  LINKUSDT: "LINK",
  UNIUSDT: "UNI",
  AAVEUSDT: "AAVE",
  CRVUSDT: "CRV",
  MATICUSDT: "MATIC",
  ARBUSDT: "ARB",
  OPUSDT: "OP",
  // base 1000 → prefixo k (confirmados um a um no meta da HL)
  SHIB1000USDT: "kSHIB",
  "1000SHIBUSDT": "kSHIB",
  "1000PEPEUSDT": "kPEPE",
  PEPE1000USDT: "kPEPE",
  "1000BONKUSDT": "kBONK",
  BONK1000USDT: "kBONK",
  "1000FLOKIUSDT": "kFLOKI",
  FLOKI1000USDT: "kFLOKI",
  "1000LUNCUSDT": "kLUNC",
  LUNC1000USDT: "kLUNC",
};

// Inverso: coin da HL → símbolo interno canônico.
const HL_REVERSE: Record<string, string> = (() => {
  const canonical: Record<string, string> = {
    kSHIB: "SHIB1000USDT",
    kPEPE: "1000PEPEUSDT",
    kBONK: "1000BONKUSDT",
    kFLOKI: "1000FLOKIUSDT",
    kLUNC: "1000LUNCUSDT",
  };
  const out: Record<string, string> = { ...canonical };
  for (const [internal, coin] of Object.entries(HL_SYMBOL_MAP)) {
    if (!out[coin]) out[coin] = internal;
  }
  return out;
})();

export class SymbolMapError extends Error {
  readonly symbol: string;
  constructor(symbol: string) {
    super(
      `simbolo_nao_mapeado: "${symbol}" não está na tabela de símbolos da Hyperliquid. ` +
      `Nenhuma ordem foi enviada. Adicione o mapeamento explícito em _shared/hl-symbols.ts ` +
      `(confira o nome exato no meta da HL) ou remova a moeda do portfólio.`,
    );
    this.name = "SymbolMapError";
    this.symbol = symbol;
  }
}

/** Símbolo interno → coin da HL. Lança SymbolMapError se não estiver na tabela. */
export function toHlSymbol(symbol: string): string {
  const key = String(symbol ?? "").trim().toUpperCase();
  const coin = HL_SYMBOL_MAP[key];
  if (!coin) throw new SymbolMapError(symbol);
  return coin;
}

/** Versão não-lançante, para telas/checagens que só querem saber se dá. */
export function tryToHlSymbol(symbol: string): string | null {
  const key = String(symbol ?? "").trim().toUpperCase();
  return HL_SYMBOL_MAP[key] ?? null;
}

/** Coin da HL → símbolo interno. Desconhecido volta com sufixo USDT (só leitura). */
export function fromHlSymbol(coin: string): string {
  const c = String(coin ?? "").trim();
  if (!c) return c;
  if (HL_REVERSE[c]) return HL_REVERSE[c];
  if (c.endsWith("USDT") || c.endsWith("USD")) return c;
  return `${c}USDT`;
}
