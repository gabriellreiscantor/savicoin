// Bitget v2 signed client (HMAC-SHA256 → base64) para USDT-M futures.
// Espelha a superfície pública do bybit-client.ts (setTradingStop, placeOrder,
// cancelAll, getOpenOrders, walletBalance, getPositionList, getOrderHistory,
// getFundingInfo) para o engine adotar sem duplicar lógica.
//
// Dormente até o engine rotear por credential.exchange === 'bitget'.
//
// Ambientes:
//   testnet = "demo trading" da Bitget → MESMA URL api.bitget.com + header
//             `paptrading: 1` em toda chamada (público e assinado). Não existe
//             host separado.
//   mainnet = api.bitget.com, sem header extra.

export type BitgetEnv = "testnet" | "mainnet";

const HOST = "https://api.bitget.com"; // mesmo host para os dois ambientes

// Proxy compartilhado (mesmo contrato do bybit-client, header X-Exchange-Env
// mais X-Exchange-Name=bitget para o servidor VPS diferenciar destinos).
const PROXY_URL = (globalThis as any).Deno?.env?.get?.("BYBIT_PROXY_URL")?.replace(/\/$/, "") || "";
const PROXY_AUTH = (globalThis as any).Deno?.env?.get?.("BYBIT_PROXY_AUTH") || "";
let _routeLogged = false;
function logRouteOnce() {
  if (_routeLogged) return;
  _routeLogged = true;
  console.log(`[bitget] rota=${PROXY_URL ? `proxy(${new URL(PROXY_URL).host})` : "direto"}`);
}

export async function bitgetFetch(env: BitgetEnv, path: string, init: RequestInit = {}): Promise<Response> {
  logRouteOnce();
  const headers = new Headers(init.headers);
  // paper trading da Bitget: mesmo host, header paptrading=1
  if (env === "testnet") headers.set("paptrading", "1");
  if (PROXY_URL) {
    headers.set("X-Exchange-Name", "bitget");
    headers.set("X-Exchange-Env", env);
    if (PROXY_AUTH) headers.set("X-Proxy-Auth", PROXY_AUTH);
    const res = await fetch(PROXY_URL + path, { ...init, headers });
    if (res.status >= 400) console.warn(`[bitget] proxy ${env} ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}`);
    return res;
  }
  const res = await fetch(HOST + path, { ...init, headers });
  if (res.status >= 400) console.warn(`[bitget] direto ${env} ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}`);
  return res;
}

export type BitgetCreds = {
  api_key: string;
  api_secret: string;
  api_passphrase: string;
  env: BitgetEnv;
};

// Bitget assina em base64 (não hex como Bybit).
async function hmacSha256Base64(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  // base64 encode
  const bytes = new Uint8Array(sig);
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// preSign = timestamp(ms) + method(UPPER) + requestPath + queryString + body
async function signedRequest(
  creds: BitgetCreds,
  method: "GET" | "POST",
  path: string,
  params: Record<string, unknown>,
): Promise<any> {
  const ts = Date.now().toString();
  let requestPath = path;
  let body = "";
  if (method === "GET") {
    const qs = new URLSearchParams(
      Object.entries(params).map(([k, v]) => [k, String(v)]),
    ).toString();
    if (qs) requestPath = `${path}?${qs}`;
  } else {
    body = JSON.stringify(params);
  }
  const preSign = ts + method + requestPath + body;
  const sign = await hmacSha256Base64(creds.api_secret, preSign);
  const res = await bitgetFetch(creds.env, requestPath, {
    method,
    headers: {
      "ACCESS-KEY": creds.api_key,
      "ACCESS-SIGN": sign,
      "ACCESS-TIMESTAMP": ts,
      "ACCESS-PASSPHRASE": creds.api_passphrase,
      "Content-Type": "application/json",
      locale: "en-US",
    },
    body: method === "POST" ? body : undefined,
  });
  return await safeJson(res, `signed ${method} ${path}`);
}

export async function safeJson(res: Response, ctx: string): Promise<any> {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch (e) {
    const snippet = raw.slice(0, 300).replace(/\s+/g, " ");
    console.error(`[bitget] ${ctx} status=${res.status} ct=${res.headers.get("content-type") ?? "?"} body="${snippet}"`);
    return { code: "-1", msg: `parse_error: ${(e as Error).message}`, _httpStatus: res.status, _body: snippet };
  }
}

// productType padrão para USDT-M perpétuos.
// mainnet: USDT-FUTURES. paper/demo: SUSDT-FUTURES.
function productType(env: BitgetEnv): string {
  return env === "testnet" ? "SUSDT-FUTURES" : "USDT-FUTURES";
}

// marginCoin correspondente.
function marginCoin(env: BitgetEnv): string {
  return env === "testnet" ? "SUSDT" : "USDT";
}

// ── Endpoints usados nas sub-fases ────────────────────────────────────────

// TP/SL nativo. holdSide: 'long' | 'short' (hedge) — em one-way, mandar sem.
// Bitget separa TP e SL em chamadas ou aceita ambos numa "plan-order" tpsl.
export function setTradingStop(
  creds: BitgetCreds,
  args: {
    symbol: string;
    takeProfit?: string;
    stopLoss?: string;
    holdSide: "long" | "short";
    triggerType?: "mark_price" | "fill_price";
  },
) {
  // Bitget V2: /api/v2/mix/order/place-tpsl-order
  const results: Promise<any>[] = [];
  const base = {
    marginCoin: marginCoin(creds.env),
    productType: productType(creds.env),
    symbol: args.symbol,
    holdSide: args.holdSide,
    triggerType: args.triggerType ?? "mark_price",
  };
  if (args.takeProfit) {
    results.push(signedRequest(creds, "POST", "/api/v2/mix/order/place-tpsl-order", {
      ...base,
      planType: "profit_plan",
      triggerPrice: args.takeProfit,
    }));
  }
  if (args.stopLoss) {
    results.push(signedRequest(creds, "POST", "/api/v2/mix/order/place-tpsl-order", {
      ...base,
      planType: "loss_plan",
      triggerPrice: args.stopLoss,
    }));
  }
  return Promise.all(results);
}

// Ordem market ou limit postOnly.
// side: 'buy' | 'sell'. tradeSide: 'open' | 'close' (Bitget hedge).
export function placeOrder(
  creds: BitgetCreds,
  args: {
    symbol: string;
    side: "buy" | "sell";
    tradeSide: "open" | "close";
    orderType: "market" | "limit";
    size: string;
    price?: string;
    reduceOnly?: boolean;
    force?: "gtc" | "ioc" | "fok" | "post_only";
    clientOid?: string;
  },
) {
  const payload: Record<string, unknown> = {
    symbol: args.symbol,
    productType: productType(creds.env),
    marginMode: "crossed",
    marginCoin: marginCoin(creds.env),
    size: args.size,
    side: args.side,
    tradeSide: args.tradeSide,
    orderType: args.orderType,
    force: args.force ?? (args.orderType === "limit" ? "post_only" : "gtc"),
    reduceOnly: args.reduceOnly ? "YES" : "NO",
  };
  if (args.price) payload.price = args.price;
  if (args.clientOid) payload.clientOid = args.clientOid;
  return signedRequest(creds, "POST", "/api/v2/mix/order/place-order", payload);
}

// Cancela todas as ordens abertas do símbolo.
export function cancelAll(creds: BitgetCreds, symbol: string) {
  return signedRequest(creds, "POST", "/api/v2/mix/order/cancel-all-orders", {
    symbol,
    productType: productType(creds.env),
    marginCoin: marginCoin(creds.env),
  });
}

// Ordens abertas (pendentes) do símbolo.
export function getOpenOrders(creds: BitgetCreds, symbol: string) {
  return signedRequest(creds, "GET", "/api/v2/mix/order/orders-pending", {
    symbol,
    productType: productType(creds.env),
  });
}

// Histórico recente (inclui Cancelled/Filled).
export function getOrderHistory(creds: BitgetCreds, symbol: string) {
  return signedRequest(creds, "GET", "/api/v2/mix/order/orders-history", {
    symbol,
    productType: productType(creds.env),
    limit: "50",
  });
}

// Equity total da conta em USDT.
export async function walletBalance(creds: BitgetCreds): Promise<number | null> {
  const j = await signedRequest(creds, "GET", "/api/v2/mix/account/accounts", {
    productType: productType(creds.env),
  });
  const row = j?.data?.find?.((r: any) => r.marginCoin === marginCoin(creds.env));
  const eq = parseFloat(row?.accountEquity ?? "");
  return Number.isFinite(eq) ? eq : null;
}

// Lista posições abertas do símbolo.
export function getPositionList(creds: BitgetCreds, symbol: string) {
  return signedRequest(creds, "GET", "/api/v2/mix/position/single-position", {
    symbol,
    productType: productType(creds.env),
    marginCoin: marginCoin(creds.env),
  });
}

// Funding rate atual + próximo pagamento (público, sem assinatura).
export async function getFundingInfo(env: BitgetEnv, symbol: string) {
  const r = await bitgetFetch(env, `/api/v2/mix/market/current-fund-rate?symbol=${symbol}&productType=${productType(env)}`);
  const j = await safeJson(r, `public funding ${env} ${symbol}`);
  const row = j?.data?.[0];
  return {
    fundingRate: parseFloat(row?.fundingRate ?? "0"),
    nextFundingTime: parseInt(row?.nextUpdate ?? "0"),
  };
}
