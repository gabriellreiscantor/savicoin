// ============================================================================
// dYdX v4 adapter — arquivo mantém o nome "bybit-client.ts" e a interface
// Bybit v5 (retCode/result.list/positionIdx/qty...) porque toda a lógica de
// trading (native-exec, engine-tick, close-coin, close-all) foi originalmente
// escrita contra Bybit. Este shim traduz TODAS as chamadas para dYdX v4 e
// devolve JSON no formato Bybit v5, para que o resto do código continue
// funcionando sem mudança semântica.
//
// FASE 1 (agora): endpoints públicos via Indexer REST — funciona sem auth
// (candles, ticker, market info). dry_run e leituras de preço funcionam.
//
// FASE 2 (próximo turno): abertura/fechamento reais via @dydxprotocol/v4-client-js.
// Enquanto isso, endpoints assinados retornam retCode=-1 com "NATIVE_UNIMPLEMENTED",
// que faz o native-exec pausar a moeda (mas mantém o portfólio no modo escolhido).
//
// Ambientes:
//   mainnet  = https://indexer.dydx.trade/v4
//   testnet  = https://indexer.v4testnet.dydx.exchange/v4
// dYdX é uma appchain Cosmos; ordens são transações assinadas broadcast pra
// validators, não POST autenticado. Por isso a fase 2 precisa do SDK Node.
// ============================================================================

export type BybitEnv = "testnet" | "mainnet"; // == DydxEnv
export type BybitCreds = {
  api_key: string;         // hex private key da API Trading Key ("0x...")
  api_secret: string;      // não usado no dYdX (mantido pra compat de schema)
  api_passphrase: string;  // não usado no dYdX
  env: BybitEnv;
  dydx_address?: string;   // "dydx1..." (dono da conta, subaccount 0)
};

const INDEXER = {
  testnet: "https://indexer.v4testnet.dydx.exchange/v4",
  mainnet: "https://indexer.dydx.trade/v4",
};

let _routeLogged = false;
function logRouteOnce() {
  if (_routeLogged) return;
  _routeLogged = true;
  console.log(`[dydx] rota=direto (indexer público)`);
}

// ── Symbol translator ──────────────────────────────────────────────────────
// Projeto usa "BTCUSDT" / "ETHUSDT" / etc.; dYdX usa "BTC-USD" / "ETH-USD".
// Mapper puramente lexical: <BASE>USDT → <BASE>-USD. Casos especiais
// (1000BONK, SHIB1000 etc) precisariam de mapa explícito no futuro.
function toDydx(symbol: string): string {
  if (!symbol) return symbol;
  if (symbol.includes("-")) return symbol; // já traduzido
  if (symbol.endsWith("USDT")) return `${symbol.slice(0, -4)}-USD`;
  if (symbol.endsWith("USD")) return `${symbol.slice(0, -3)}-USD`;
  return symbol;
}
function fromDydx(symbol: string): string {
  if (!symbol) return symbol;
  if (symbol.endsWith("-USD")) return `${symbol.slice(0, -4)}USDT`;
  return symbol;
}

// ── HTTP core (indexer público) ───────────────────────────────────────────
async function indexerGet(env: BybitEnv, path: string): Promise<Response> {
  logRouteOnce();
  const url = `${INDEXER[env]}${path}`;
  const res = await fetch(url, { method: "GET", headers: { accept: "application/json" } });
  if (res.status >= 400) {
    const body = await res.clone().text().catch(() => "");
    console.warn(`[dydx] GET ${path} → ${res.status} :: ${body.slice(0, 200)}`);
  }
  return res;
}

// ── Interval map Bybit → dYdX resolution ──────────────────────────────────
function mapResolution(bybitInterval: string): string {
  const map: Record<string, string> = {
    "1": "1MIN", "5": "5MINS", "15": "15MINS", "30": "30MINS",
    "60": "1HOUR", "240": "4HOURS", "D": "1DAY",
  };
  return map[bybitInterval] ?? "1MIN";
}

// ── bybitFetch shim ────────────────────────────────────────────────────────
// Intercepta paths Bybit v5 e devolve Response com JSON em shape Bybit.
export async function bybitFetch(env: BybitEnv, path: string, _init: RequestInit = {}): Promise<Response> {
  const [rawPath, rawQs] = path.split("?");
  const qs = new URLSearchParams(rawQs ?? "");
  const symbol = qs.get("symbol") ?? "";
  const dSym = toDydx(symbol);

  // /v5/market/tickers?category=linear&symbol=X
  if (rawPath === "/v5/market/tickers") {
    // dYdX indexer não tem "ticker" simples; usa /perpetualMarkets/{ticker}
    // que devolve oraclePrice + nextFundingRate.
    const r = await indexerGet(env, `/perpetualMarkets/${dSym}`);
    const j = await r.json().catch(() => ({} as any));
    const m = j?.markets?.[dSym] ?? null;
    const bybitBody = {
      retCode: m ? 0 : -1,
      retMsg: m ? "" : `dydx: mercado ${dSym} não encontrado em ${env}`,
      result: {
        list: m ? [{
          symbol,
          lastPrice: String(m.oraclePrice ?? m.priceChange24H ?? "0"),
          fundingRate: String(m.nextFundingRate ?? "0"),
          nextFundingTime: "0", // dYdX v4: funding a cada hora, sem timestamp explícito no market
        }] : [],
      },
    };
    return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
  }

  // /v5/market/kline?category=linear&symbol=X&interval=Y&limit=Z (Bybit devolve DESC)
  if (rawPath === "/v5/market/kline") {
    const interval = qs.get("interval") ?? "1";
    const limit = qs.get("limit") ?? "30";
    const reso = mapResolution(interval);
    const r = await indexerGet(env, `/candles/perpetualMarkets/${dSym}?resolution=${reso}&limit=${limit}`);
    const j = await r.json().catch(() => ({} as any));
    const rows: any[] = Array.isArray(j?.candles) ? j.candles : [];
    // dYdX devolve DESC (mais recente primeiro) — igual Bybit v5. Não precisa reverter.
    // Formato Bybit: [ts, o, h, l, c, v, turnover]
    const list = rows.map((c) => [
      String(new Date(c.startedAt).getTime()),
      String(c.open ?? "0"),
      String(c.high ?? "0"),
      String(c.low ?? "0"),
      String(c.close ?? "0"),
      String(c.baseTokenVolume ?? "0"),
      String(c.usdVolume ?? "0"),
    ]);
    const bybitBody = {
      retCode: 0, retMsg: "",
      result: { symbol, category: "linear", list },
    };
    return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
  }

  // /v5/market/instruments-info?category=linear&symbol=X
  if (rawPath === "/v5/market/instruments-info") {
    const r = await indexerGet(env, `/perpetualMarkets/${dSym}`);
    const j = await r.json().catch(() => ({} as any));
    const m = j?.markets?.[dSym] ?? null;
    // dYdX fields:
    //   stepSize (qty step)
    //   tickSize (price step)
    //   minOrderSize (min base qty)
    // Não expõe minNotional explícito — assumimos 1 USD como piso conservador.
    const list = m ? [{
      symbol,
      lotSizeFilter: {
        qtyStep: String(m.stepSize ?? "0.001"),
        minOrderQty: String(m.minOrderSize ?? "0"),
        minNotionalValue: "1",
      },
      priceFilter: {
        tickSize: String(m.tickSize ?? "0.01"),
      },
    }] : [];
    const bybitBody = {
      retCode: m ? 0 : -1,
      retMsg: m ? "" : `dydx: instruments-info ${dSym} não encontrado`,
      result: { list },
    };
    return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
  }

  console.warn(`[dydx] bybitFetch path não mapeado: ${path}`);
  return new Response(JSON.stringify({ retCode: -1, retMsg: `unmapped path ${rawPath}`, result: { list: [] } }), {
    status: 500, headers: { "content-type": "application/json" },
  });
}

export async function safeJson(res: Response, ctx: string): Promise<any> {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch (e) {
    const snippet = raw.slice(0, 300).replace(/\s+/g, " ");
    console.error(`[dydx] ${ctx} status=${res.status} ct=${res.headers.get("content-type") ?? "?"} body="${snippet}"`);
    return { retCode: -1, retMsg: `parse_error: ${(e as Error).message}`, _httpStatus: res.status, _body: snippet };
  }
}

// ============================================================================
// SIGNED / TRADING — FASE 2 (SDK não integrado ainda)
// ============================================================================
// Todos retornam shape Bybit com retCode=-1 e retMsg começando com
// "NATIVE_UNIMPLEMENTED" → native-exec detecta e pausa APENAS a moeda,
// preservando o portfólio no modo escolhido.
// ============================================================================

const UNIMPL = {
  retCode: -1,
  retMsg: "NATIVE_UNIMPLEMENTED: abertura/fechamento real no dYdX v4 exige SDK Cosmos — fase 2 da migração. Use dry_run enquanto isso.",
  result: {},
};

export async function placeOrder(
  _creds: BybitCreds,
  _args: {
    symbol: string; side: "Buy" | "Sell"; orderType: "Market" | "Limit";
    qty: string; price?: string; positionIdx: 0 | 1 | 2;
    reduceOnly?: boolean; timeInForce?: "GTC" | "IOC" | "FOK" | "PostOnly";
    orderLinkId?: string;
  },
) {
  return { ...UNIMPL };
}

export async function setLeverage(_creds: BybitCreds, _args: { symbol: string; positionIdx: 0 | 1 | 2; leverage: number | string }) {
  // dYdX não expõe set-leverage direto (cross-margin automático). No-op OK.
  return { retCode: 0, retMsg: "dydx: leverage é gerenciada automaticamente (cross-margin).", result: {} };
}

export async function setTradingStop(_creds: BybitCreds, _args: {
  symbol: string; positionIdx: 0 | 1 | 2;
  takeProfit?: string; stopLoss?: string;
  tpTriggerBy?: string; slTriggerBy?: string;
}) {
  return { ...UNIMPL };
}

export async function cancelAll(_creds: BybitCreds, _symbol: string) {
  return { ...UNIMPL };
}

export async function getOpenOrders(creds: BybitCreds, symbol: string) {
  // Fase 1: lê via indexer se o address estiver disponível — sem auth.
  if (!creds.dydx_address) return { retCode: 0, retMsg: "", result: { list: [] } };
  const r = await indexerGet(creds.env, `/orders?address=${creds.dydx_address}&subaccountNumber=0&status=OPEN&ticker=${toDydx(symbol)}&limit=100`);
  const j = await r.json().catch(() => [] as any);
  const rows: any[] = Array.isArray(j) ? j : [];
  const list = rows.map((o) => ({
    orderLinkId: o.clientId ?? "",
    orderId: o.id ?? "",
    orderStatus: o.status === "OPEN" ? "New" : (o.status === "FILLED" ? "Filled" : o.status),
    symbol: fromDydx(o.ticker ?? "") || symbol,
    side: o.side === "BUY" ? "Buy" : "Sell",
    price: String(o.price ?? "0"),
    qty: String(o.size ?? "0"),
  }));
  return { retCode: 0, retMsg: "", result: { list } };
}

export async function getOrderHistory(creds: BybitCreds, symbol: string) {
  if (!creds.dydx_address) return { retCode: 0, retMsg: "", result: { list: [] } };
  const r = await indexerGet(creds.env, `/orders?address=${creds.dydx_address}&subaccountNumber=0&ticker=${toDydx(symbol)}&limit=50`);
  const j = await r.json().catch(() => [] as any);
  const rows: any[] = Array.isArray(j) ? j : [];
  const list = rows.map((o) => ({
    orderLinkId: o.clientId ?? "",
    orderId: o.id ?? "",
    orderStatus: o.status === "CANCELED" ? "Cancelled" : (o.status === "FILLED" ? "Filled" : o.status === "OPEN" ? "New" : o.status),
    symbol: fromDydx(o.ticker ?? "") || symbol,
    side: o.side === "BUY" ? "Buy" : "Sell",
    price: String(o.price ?? "0"),
    qty: String(o.size ?? "0"),
  }));
  return { retCode: 0, retMsg: "", result: { list } };
}

export async function walletBalance(creds: BybitCreds): Promise<number | null> {
  if (!creds.dydx_address) return null;
  const r = await indexerGet(creds.env, `/addresses/${creds.dydx_address}/subaccountNumber/0`);
  const j = await r.json().catch(() => ({} as any));
  const eq = parseFloat(j?.subaccount?.equity ?? j?.equity ?? "");
  return Number.isFinite(eq) ? eq : null;
}

export async function getPositionList(creds: BybitCreds, symbol: string) {
  if (!creds.dydx_address) return { retCode: 0, retMsg: "", result: { list: [] } };
  const r = await indexerGet(creds.env, `/addresses/${creds.dydx_address}/subaccountNumber/0`);
  const j = await r.json().catch(() => ({} as any));
  const positions = j?.subaccount?.openPerpetualPositions ?? {};
  const dSym = toDydx(symbol);
  const p = positions?.[dSym];
  if (!p || parseFloat(p.size ?? "0") === 0) return { retCode: 0, retMsg: "", result: { list: [] } };
  const sizeNum = parseFloat(p.size ?? "0");
  const isShort = sizeNum < 0 || p.side === "SHORT";
  const list = [{
    symbol,
    positionIdx: 0 as const, // dYdX é one-way por design
    side: isShort ? "Sell" : "Buy",
    size: String(Math.abs(sizeNum)),
    avgPrice: String(p.entryPrice ?? "0"),
    curRealisedPnl: String(p.realizedPnl ?? "0"),
    unrealisedPnl: String(p.unrealizedPnl ?? "0"),
    leverage: "1", // dYdX não expõe leverage por posição — cross-margin
  }];
  return { retCode: 0, retMsg: "", result: { list } };
}

export async function getLastClosedPnl(
  creds: BybitCreds, _symbol: string, _holdSide?: "long" | "short",
): Promise<number | null> {
  // Fase 1: sem histórico de posições fechadas via indexer no shim.
  // O reconcile cai no fallback (curRealisedPnl da posição em aberto — que já é 0 quando zerou).
  if (!creds.dydx_address) return null;
  return null;
}

export async function getFundingInfo(env: BybitEnv, symbol: string): Promise<{ fundingRate: number; nextFundingTime: number }> {
  const r = await indexerGet(env, `/perpetualMarkets/${toDydx(symbol)}`);
  const j = await r.json().catch(() => ({} as any));
  const m = j?.markets?.[toDydx(symbol)] ?? null;
  return {
    fundingRate: parseFloat(m?.nextFundingRate ?? "0") || 0,
    nextFundingTime: 0, // dYdX não expõe timestamp exato do próximo funding no indexer
  };
}
