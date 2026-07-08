// Bybit v5 signed client (HMAC-SHA256).
// Ainda NÃO acionado pelo engine em produção — os modos de execução default são dry_run.
// Sub-fases futuras (TP/SL nativos reduce-only, camadas maker limit) vão ligar chamadas aqui.

export type BybitEnv = "testnet" | "mainnet";

const HOSTS: Record<BybitEnv, string> = {
  testnet: "https://api-testnet.bybit.com",
  mainnet: "https://api.bybit.com",
};

// ── Proxy opcional ──────────────────────────────────────────────────────────
// Quando BYBIT_PROXY_URL está setado (ex.: https://savi-bybit.workers.dev
// ou https://minha-vps.tld), TODAS as chamadas à Bybit passam pelo proxy.
// O proxy recebe: método + path + query + body originais + headers
//   X-Bybit-Env: testnet|mainnet   → indica o host de destino
//   X-Proxy-Auth: <BYBIT_PROXY_AUTH> → shared secret
// e devolve status/body cru da Bybit.
const PROXY_URL = (globalThis as any).Deno?.env?.get?.("BYBIT_PROXY_URL")?.replace(/\/$/, "") || "";
const PROXY_AUTH = (globalThis as any).Deno?.env?.get?.("BYBIT_PROXY_AUTH") || "";
let _routeLogged = false;
function logRouteOnce() {
  if (_routeLogged) return;
  _routeLogged = true;
  console.log(`[bybit] rota=${PROXY_URL ? `proxy(${new URL(PROXY_URL).host})` : "direto"}`);
}

// Wrapper único p/ egress à Bybit. Todas as fetches (públicas ou assinadas)
// devem passar por aqui — só assim BYBIT_PROXY_URL cobre tudo.
export async function bybitFetch(env: BybitEnv, path: string, init: RequestInit = {}): Promise<Response> {
  logRouteOnce();
  const headers = new Headers(init.headers);
  if (PROXY_URL) {
    headers.set("X-Bybit-Env", env);
    if (PROXY_AUTH) headers.set("X-Proxy-Auth", PROXY_AUTH);
    const url = PROXY_URL + path; // path já inclui querystring quando aplicável
    const res = await fetch(url, { ...init, headers });
    if (res.status >= 400) console.warn(`[bybit] proxy ${env} ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}`);
    return res;
  }
  const res = await fetch(HOSTS[env] + path, { ...init, headers });
  if (res.status >= 400) console.warn(`[bybit] direto ${env} ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}`);
  return res;
}

export type BybitCreds = { api_key: string; api_secret: string; env: BybitEnv };

async function hmacSha256Hex(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function signedRequest(
  creds: BybitCreds,
  method: "GET" | "POST",
  path: string,
  params: Record<string, unknown>,
): Promise<any> {
  const ts = Date.now().toString();
  const recvWindow = "5000";
  const bodyOrQuery = method === "GET"
    ? new URLSearchParams(
        Object.entries(params).map(([k, v]) => [k, String(v)]),
      ).toString()
    : JSON.stringify(params);
  const preSign = ts + creds.api_key + recvWindow + bodyOrQuery;
  const sign = await hmacSha256Hex(creds.api_secret, preSign);
  const pathWithQuery = path + (method === "GET" && bodyOrQuery ? `?${bodyOrQuery}` : "");
  const res = await bybitFetch(creds.env, pathWithQuery, {
    method,
    headers: {
      "X-BAPI-API-KEY": creds.api_key,
      "X-BAPI-TIMESTAMP": ts,
      "X-BAPI-RECV-WINDOW": recvWindow,
      "X-BAPI-SIGN": sign,
      "Content-Type": "application/json",
    },
    body: method === "POST" ? bodyOrQuery : undefined,
  });
  return await safeJson(res, `signed ${method} ${path}`);
}

// Parse defensivo: nunca deixa SyntaxError vazar. Loga corpo bruto truncado.
export async function safeJson(res: Response, ctx: string): Promise<any> {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch (e) {
    const snippet = raw.slice(0, 300).replace(/\s+/g, " ");
    console.error(`[bybit] ${ctx} status=${res.status} ct=${res.headers.get("content-type") ?? "?"} body="${snippet}"`);
    return { retCode: -1, retMsg: `parse_error: ${(e as Error).message}`, _httpStatus: res.status, _body: snippet };
  }
}

// --- Endpoints usados nas sub-fases futuras ---

// positionIdx: 0 = one-way, 1 = long (hedge), 2 = short (hedge).
export function setTradingStop(
  creds: BybitCreds,
  args: {
    symbol: string;
    takeProfit?: string;
    stopLoss?: string;
    positionIdx: 0 | 1 | 2;
    tpTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
    slTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
  },
) {
  return signedRequest(creds, "POST", "/v5/position/trading-stop", {
    category: "linear",
    symbol: args.symbol,
    takeProfit: args.takeProfit ?? "0",
    stopLoss: args.stopLoss ?? "0",
    tpTriggerBy: args.tpTriggerBy ?? "LastPrice",
    slTriggerBy: args.slTriggerBy ?? "LastPrice",
    tpslMode: "Full",
    positionIdx: args.positionIdx,
  });
}

// Ordem market ou limit postOnly (para camadas maker).
export function placeOrder(
  creds: BybitCreds,
  args: {
    symbol: string;
    side: "Buy" | "Sell";
    orderType: "Market" | "Limit";
    qty: string;
    price?: string;
    positionIdx: 0 | 1 | 2;
    reduceOnly?: boolean;
    timeInForce?: "GTC" | "IOC" | "FOK" | "PostOnly";
    orderLinkId?: string;
  },
) {
  const payload: Record<string, unknown> = {
    category: "linear",
    symbol: args.symbol,
    side: args.side,
    orderType: args.orderType,
    qty: args.qty,
    positionIdx: args.positionIdx,
    reduceOnly: args.reduceOnly ?? false,
    timeInForce: args.timeInForce ?? (args.orderType === "Limit" ? "PostOnly" : "IOC"),
  };
  if (args.price) payload.price = args.price;
  if (args.orderLinkId) payload.orderLinkId = args.orderLinkId;
  return signedRequest(creds, "POST", "/v5/order/create", payload);
}

// Cancela todas as ordens do símbolo (usado em kill switch).
export function cancelAll(creds: BybitCreds, symbol: string) {
  return signedRequest(creds, "POST", "/v5/order/cancel-all", {
    category: "linear",
    symbol,
  });
}

// Lista ordens abertas / recentes (últimos 7 dias) — usado no reconcile para detectar
// PostOnly que a Bybit rejeitou/cancelou por atravessar o book.
export function getOpenOrders(creds: BybitCreds, symbol: string) {
  return signedRequest(creds, "GET", "/v5/order/realtime", {
    category: "linear",
    symbol,
  });
}

// Wallet balance da conta (UNIFIED). Devolve totalEquity em USD.
export async function walletBalance(creds: BybitCreds): Promise<number | null> {
  const j = await signedRequest(creds, "GET", "/v5/account/wallet-balance", {
    accountType: "UNIFIED",
  });
  const eq = parseFloat(j?.result?.list?.[0]?.totalEquity ?? "");
  return Number.isFinite(eq) ? eq : null;
}

// Lista posições abertas do símbolo (assinado).
export function getPositionList(creds: BybitCreds, symbol: string) {
  return signedRequest(creds, "GET", "/v5/position/list", {
    category: "linear",
    symbol,
  });
}


// Histórico recente de ordens (inclui Cancelled/Rejected que caem do realtime rápido).
export function getOrderHistory(creds: BybitCreds, symbol: string) {
  return signedRequest(creds, "GET", "/v5/order/history", {
    category: "linear",
    symbol,
    limit: "50",
  });
}


// Consulta funding rate atual + próximo pagamento (público, sem assinatura).
export async function getFundingInfo(env: BybitEnv, symbol: string) {
  const r = await fetch(`${HOSTS[env]}/v5/market/tickers?category=linear&symbol=${symbol}`);
  const j = await safeJson(r, `public tickers ${env} ${symbol}`);
  const row = j?.result?.list?.[0];
  return {
    fundingRate: parseFloat(row?.fundingRate ?? "0"),
    nextFundingTime: parseInt(row?.nextFundingTime ?? "0"),
  };
}
