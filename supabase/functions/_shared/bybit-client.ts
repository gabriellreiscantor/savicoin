// ============================================================================
// Hyperliquid adapter — arquivo mantém o nome legado "bybit-client.ts" e a
// interface Bybit v5 (retCode / result.list / positionIdx / qty …) porque toda
// a lógica de trading (native-exec, engine-tick, close-coin, close-all) foi
// originalmente escrita contra Bybit. Este shim traduz TODAS as chamadas para
// a API pública da Hyperliquid e devolve JSON no shape Bybit v5, para que o
// resto do código continue funcionando sem mudança semântica.
//
// FASE 1 (agora): endpoints públicos via `POST /info` — funciona sem auth
// (candles, mark price, meta, posições, ordens abertas). dry_run e leituras
// funcionam ponta a ponta.
//
// FASE 2 (próximo passo): abertura/fechamento reais via `POST /exchange` com
// assinatura EIP-712 (secp256k1 + keccak256 + msgpack). Enquanto isso, os
// endpoints assinados retornam retCode=-1 "NATIVE_UNIMPLEMENTED", o que faz
// o native-exec pausar apenas a moeda (portfolio segue no modo escolhido).
//
// Ambientes:
//   mainnet  = https://api.hyperliquid.xyz
//   testnet  = https://api.hyperliquid-testnet.xyz
//
// Símbolos: Hyperliquid usa "BTC", "ETH", "SOL" (sem sufixo). O projeto usa
// "BTCUSDT" — mapper lexical strippa "USDT".
// ============================================================================

export type BybitEnv = "testnet" | "mainnet"; // == HyperliquidEnv
export type BybitCreds = {
  api_key: string;         // private key da API Wallet (hex 0x… 64 chars)
  api_secret: string;      // não usado (mantido pra compat de schema)
  api_passphrase: string;  // não usado
  env: BybitEnv;
  wallet_address?: string; // endereço EVM 0x… do dono da conta
};

const HL = {
  testnet: "https://api.hyperliquid-testnet.xyz",
  mainnet: "https://api.hyperliquid.xyz",
};

let _routeLogged = false;
function logRouteOnce() {
  if (_routeLogged) return;
  _routeLogged = true;
  console.log(`[hyperliquid] rota=direto (api pública)`);
}

// ── Symbol translator ──────────────────────────────────────────────────────
// Projeto: "BTCUSDT" / "ETHUSDT" / "1000BONKUSDT".  Hyperliquid: "BTC" / "ETH"
// / "kBONK" (Hyperliquid usa prefixo "k" pra tokens em base 1000, mas isso
// varia; por enquanto strip "USDT" simples cobre BTC/ETH/SOL/DOGE/AVAX/etc.).
function toHl(symbol: string): string {
  if (!symbol) return symbol;
  if (symbol.endsWith("USDT")) return symbol.slice(0, -4);
  if (symbol.endsWith("USD")) return symbol.slice(0, -3);
  return symbol;
}
function fromHl(symbol: string): string {
  if (!symbol) return symbol;
  if (symbol.endsWith("USDT") || symbol.endsWith("USD")) return symbol;
  return `${symbol}USDT`;
}

// ── HTTP core (Hyperliquid public info API) ────────────────────────────────
async function hlPost(env: BybitEnv, path: string, body: any): Promise<Response> {
  logRouteOnce();
  const url = `${HL[env]}${path}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status >= 400) {
    const txt = await res.clone().text().catch(() => "");
    console.warn(`[hyperliquid] POST ${path} ${JSON.stringify(body).slice(0, 100)} → ${res.status} :: ${txt.slice(0, 200)}`);
  }
  return res;
}

// ── Meta cache (universe: perp coins + tick/sz decimals) ───────────────────
type MetaAsset = { name: string; szDecimals: number; maxLeverage: number };
let _metaCache: { env: BybitEnv; ts: number; assets: MetaAsset[] } | null = null;

async function getMeta(env: BybitEnv): Promise<MetaAsset[]> {
  if (_metaCache && _metaCache.env === env && Date.now() - _metaCache.ts < 3600_000) {
    return _metaCache.assets;
  }
  const r = await hlPost(env, "/info", { type: "meta" });
  const j = await r.json().catch(() => ({} as any));
  const universe: any[] = Array.isArray(j?.universe) ? j.universe : [];
  const assets: MetaAsset[] = universe.map((u) => ({
    name: String(u.name),
    szDecimals: Number(u.szDecimals ?? 3),
    maxLeverage: Number(u.maxLeverage ?? 50),
  }));
  _metaCache = { env, ts: Date.now(), assets };
  return assets;
}

async function getAssetInfo(env: BybitEnv, coin: string): Promise<MetaAsset | null> {
  const assets = await getMeta(env);
  return assets.find((a) => a.name === coin) ?? null;
}

async function getMarkPrice(env: BybitEnv, coin: string): Promise<number | null> {
  const r = await hlPost(env, "/info", { type: "allMids" });
  const j = await r.json().catch(() => ({} as any));
  const px = j?.[coin];
  return px ? parseFloat(px) : null;
}

// ── Interval map Bybit → Hyperliquid ──────────────────────────────────────
function mapInterval(bybitInterval: string): string {
  const map: Record<string, string> = {
    "1": "1m", "5": "5m", "15": "15m", "30": "30m",
    "60": "1h", "240": "4h", "D": "1d",
  };
  return map[bybitInterval] ?? "1m";
}
function intervalToMs(hlInterval: string): number {
  const m: Record<string, number> = {
    "1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
    "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000,
  };
  return m[hlInterval] ?? 60_000;
}

// ── bybitFetch shim ────────────────────────────────────────────────────────
// Intercepta paths Bybit v5 e devolve Response com JSON em shape Bybit.
export async function bybitFetch(env: BybitEnv, path: string, _init: RequestInit = {}): Promise<Response> {
  const [rawPath, rawQs] = path.split("?");
  const qs = new URLSearchParams(rawQs ?? "");
  const symbol = qs.get("symbol") ?? "";
  const coin = toHl(symbol);

  // /v5/market/tickers?category=linear&symbol=X
  if (rawPath === "/v5/market/tickers") {
    const px = await getMarkPrice(env, coin);
    const bybitBody = {
      retCode: px != null ? 0 : -1,
      retMsg: px != null ? "" : `hyperliquid: mercado ${coin} não encontrado em ${env}`,
      result: {
        list: px != null ? [{
          symbol,
          lastPrice: String(px),
          fundingRate: "0",
          nextFundingTime: "0",
        }] : [],
      },
    };
    return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
  }

  // /v5/market/kline?category=linear&symbol=X&interval=Y&limit=Z
  if (rawPath === "/v5/market/kline") {
    const interval = qs.get("interval") ?? "1";
    const limit = Math.max(1, Math.min(1000, parseInt(qs.get("limit") ?? "30")));
    const hlInt = mapInterval(interval);
    const endTime = Date.now();
    const startTime = endTime - intervalToMs(hlInt) * (limit + 1);
    const r = await hlPost(env, "/info", {
      type: "candleSnapshot",
      req: { coin, interval: hlInt, startTime, endTime },
    });
    const j = await r.json().catch(() => [] as any);
    const rows: any[] = Array.isArray(j) ? j : [];
    // Bybit v5 devolve DESC (mais recente primeiro). HL devolve ASC → invertemos.
    const list = rows.slice().reverse().map((c) => [
      String(c.t ?? c.T ?? 0),                      // ts
      String(c.o ?? "0"),                           // open
      String(c.h ?? "0"),                           // high
      String(c.l ?? "0"),                           // low
      String(c.c ?? "0"),                           // close
      String(c.v ?? "0"),                           // baseVolume
      String((parseFloat(c.v ?? "0") * parseFloat(c.c ?? "0")).toFixed(2)), // turnover
    ]);
    const bybitBody = { retCode: 0, retMsg: "", result: { symbol, category: "linear", list } };
    return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
  }

  // /v5/market/instruments-info?category=linear&symbol=X
  if (rawPath === "/v5/market/instruments-info") {
    const asset = await getAssetInfo(env, coin);
    if (!asset) {
      const bybitBody = { retCode: -1, retMsg: `hyperliquid: instruments-info ${coin} não encontrado`, result: { list: [] } };
      return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
    }
    // HL: size step = 10^-szDecimals. Preço: até 5 dígitos significativos OU 6 decimais (o mais restritivo).
    // Aproximação: qty step = 10^-szDecimals; min qty ≈ qty step; min notional = 10 USD (piso HL).
    const qtyStep = Math.pow(10, -asset.szDecimals);
    // tickSize é dinâmico em HL (5 sig figs). Estimamos do mark price atual pra ficar seguro.
    const mark = await getMarkPrice(env, coin) ?? 1;
    const magnitude = Math.floor(Math.log10(Math.max(mark, 1e-9)));
    const tickSize = Math.max(Math.pow(10, magnitude - 4), 1e-6);
    const list = [{
      symbol,
      lotSizeFilter: {
        qtyStep: String(qtyStep),
        minOrderQty: String(qtyStep),
        minNotionalValue: "10", // Hyperliquid: min order notional é $10.
      },
      priceFilter: {
        tickSize: String(tickSize),
      },
    }];
    const bybitBody = { retCode: 0, retMsg: "", result: { list } };
    return new Response(JSON.stringify(bybitBody), { status: 200, headers: { "content-type": "application/json" } });
  }

  console.warn(`[hyperliquid] bybitFetch path não mapeado: ${path}`);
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
    console.error(`[hyperliquid] ${ctx} status=${res.status} ct=${res.headers.get("content-type") ?? "?"} body="${snippet}"`);
    return { retCode: -1, retMsg: `parse_error: ${(e as Error).message}`, _httpStatus: res.status, _body: snippet };
  }
}

// ============================================================================
// SIGNED / TRADING — FASE 2 (assinatura EIP-712 não integrada ainda)
// ============================================================================
// Retornam shape Bybit com retCode=-1 e retMsg começando com
// "NATIVE_UNIMPLEMENTED" → native-exec detecta e pausa APENAS a moeda,
// preservando o portfólio no modo escolhido.
// ============================================================================

const UNIMPL = {
  retCode: -1,
  retMsg: "NATIVE_UNIMPLEMENTED: envio de ordens na Hyperliquid exige assinatura EIP-712 — fase 2 da migração. Use dry_run enquanto isso.",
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

// Ação `updateLeverage` assinada — primeira chamada REAL do executor Hyperliquid.
// Valida a stack de assinatura (msgpack canônico + EIP-712 L1 + secp256k1) na testnet
// antes de habilitar placeOrder/cancelAll (Fase 2).
export async function setLeverage(creds: BybitCreds, args: { symbol: string; positionIdx: 0 | 1 | 2; leverage: number | string }) {
  try {
    const { signL1Action } = await import("./hl-sign.ts");
    const coin = toHl(args.symbol);
    const assets = await getMeta(creds.env);
    const assetIdx = assets.findIndex((a) => a.name === coin);
    if (assetIdx < 0) return { retCode: -1, retMsg: `hyperliquid: asset ${coin} não encontrado no universe`, result: {} };
    const lev = Math.max(1, Math.floor(Number(args.leverage) || 1));
    const action = { type: "updateLeverage", asset: assetIdx, isCross: true, leverage: lev };
    const nonce = Date.now();
    const isMainnet = creds.env === "mainnet";
    const sig = signL1Action(creds.api_key, action, nonce, null, isMainnet, null);
    const body = { action, nonce, signature: sig, vaultAddress: null };
    const r = await hlPost(creds.env, "/exchange", body);
    const j = await r.json().catch(() => ({} as any));
    if (j?.status === "ok") return { retCode: 0, retMsg: "updateLeverage ok", result: j };
    return { retCode: -1, retMsg: `hyperliquid updateLeverage: ${JSON.stringify(j).slice(0, 200)}`, result: j };
  } catch (e: any) {
    return { retCode: -1, retMsg: `updateLeverage exception: ${String(e?.message ?? e).slice(0, 200)}`, result: {} };
  }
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
  if (!creds.wallet_address) return { retCode: 0, retMsg: "", result: { list: [] } };
  const coin = toHl(symbol);
  const r = await hlPost(creds.env, "/info", { type: "openOrders", user: creds.wallet_address });
  const j = await r.json().catch(() => [] as any);
  const rows: any[] = Array.isArray(j) ? j : [];
  const list = rows.filter((o) => (o.coin ?? "") === coin).map((o) => ({
    orderLinkId: String(o.cloid ?? o.oid ?? ""),
    orderId: String(o.oid ?? ""),
    orderStatus: "New",
    symbol,
    side: o.side === "B" ? "Buy" : "Sell",
    price: String(o.limitPx ?? "0"),
    qty: String(o.sz ?? "0"),
  }));
  return { retCode: 0, retMsg: "", result: { list } };
}

export async function getOrderHistory(creds: BybitCreds, symbol: string) {
  if (!creds.wallet_address) return { retCode: 0, retMsg: "", result: { list: [] } };
  const coin = toHl(symbol);
  const r = await hlPost(creds.env, "/info", { type: "historicalOrders", user: creds.wallet_address });
  const j = await r.json().catch(() => [] as any);
  const rows: any[] = Array.isArray(j) ? j : [];
  const list = rows.filter((row) => (row?.order?.coin ?? "") === coin).slice(0, 50).map((row) => {
    const o = row.order ?? {};
    const s: string = row.status ?? "";
    const mappedStatus = s === "filled" ? "Filled" : s === "canceled" ? "Cancelled" : s === "open" ? "New" : s;
    return {
      orderLinkId: String(o.cloid ?? o.oid ?? ""),
      orderId: String(o.oid ?? ""),
      orderStatus: mappedStatus,
      symbol: fromHl(o.coin ?? "") || symbol,
      side: o.side === "B" ? "Buy" : "Sell",
      price: String(o.limitPx ?? "0"),
      qty: String(o.sz ?? "0"),
    };
  });
  return { retCode: 0, retMsg: "", result: { list } };
}

export async function walletBalance(creds: BybitCreds): Promise<number | null> {
  if (!creds.wallet_address) return null;
  const r = await hlPost(creds.env, "/info", { type: "clearinghouseState", user: creds.wallet_address });
  const j = await r.json().catch(() => ({} as any));
  const eq = parseFloat(j?.marginSummary?.accountValue ?? j?.crossMarginSummary?.accountValue ?? "");
  return Number.isFinite(eq) ? eq : null;
}

export async function getPositionList(creds: BybitCreds, symbol: string) {
  if (!creds.wallet_address) return { retCode: 0, retMsg: "", result: { list: [] } };
  const r = await hlPost(creds.env, "/info", { type: "clearinghouseState", user: creds.wallet_address });
  const j = await r.json().catch(() => ({} as any));
  const coin = toHl(symbol);
  const positions: any[] = Array.isArray(j?.assetPositions) ? j.assetPositions : [];
  const p = positions.find((x) => x?.position?.coin === coin)?.position;
  if (!p || parseFloat(p.szi ?? "0") === 0) return { retCode: 0, retMsg: "", result: { list: [] } };
  const sizeNum = parseFloat(p.szi ?? "0");
  const isShort = sizeNum < 0;
  const list = [{
    symbol,
    positionIdx: 0 as const, // Hyperliquid: one-way por default
    side: isShort ? "Sell" : "Buy",
    size: String(Math.abs(sizeNum)),
    avgPrice: String(p.entryPx ?? "0"),
    curRealisedPnl: "0", // não exposto no clearinghouseState em aberto
    unrealisedPnl: String(p.unrealizedPnl ?? "0"),
    leverage: String(p.leverage?.value ?? "1"),
  }];
  return { retCode: 0, retMsg: "", result: { list } };
}

export async function getLastClosedPnl(
  creds: BybitCreds, symbol: string, _holdSide?: "long" | "short",
): Promise<number | null> {
  if (!creds.wallet_address) return null;
  const coin = toHl(symbol);
  const r = await hlPost(creds.env, "/info", { type: "userFills", user: creds.wallet_address });
  const j = await r.json().catch(() => [] as any);
  const fills: any[] = Array.isArray(j) ? j : [];
  const own = fills.filter((f) => f?.coin === coin).slice(0, 20);
  if (own.length === 0) return null;
  // Somas fills mais recentes com closedPnl != 0 até acumular um ciclo.
  let sum = 0;
  let any = false;
  for (const f of own) {
    const pnl = parseFloat(f?.closedPnl ?? "0");
    if (Number.isFinite(pnl) && pnl !== 0) { sum += pnl; any = true; }
    if (any && pnl === 0) break; // saiu do bloco do último ciclo
  }
  return any ? sum : null;
}

export async function getFundingInfo(env: BybitEnv, symbol: string): Promise<{ fundingRate: number; nextFundingTime: number }> {
  const coin = toHl(symbol);
  const r = await hlPost(env, "/info", { type: "metaAndAssetCtxs" });
  const j = await r.json().catch(() => [] as any);
  // metaAndAssetCtxs devolve [meta, assetCtxs[]]
  const meta = Array.isArray(j) ? j[0] : null;
  const ctxs = Array.isArray(j) ? j[1] : null;
  if (!meta || !Array.isArray(ctxs)) return { fundingRate: 0, nextFundingTime: 0 };
  const idx = (meta.universe as any[]).findIndex((u) => u.name === coin);
  if (idx < 0) return { fundingRate: 0, nextFundingTime: 0 };
  const funding = parseFloat(ctxs[idx]?.funding ?? "0") || 0;
  return { fundingRate: funding, nextFundingTime: 0 };
}
