// Bybit v5 signed client (HMAC-SHA256). Uso a partir das edge functions.
// Ainda NÃO acionado pelo engine em produção — os modos de execução default são dry_run.
// Sub-fase futura (TP/SL nativos e maker limit) vai ligar chamadas aqui.

export type BybitEnv = "testnet" | "mainnet";

const HOSTS: Record<BybitEnv, string> = {
  testnet: "https://api-testnet.bybit.com",
  mainnet: "https://api.bybit.com",
};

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
  const url = HOSTS[creds.env] + path + (method === "GET" && bodyOrQuery ? `?${bodyOrQuery}` : "");
  const res = await fetch(url, {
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
  return await res.json();
}

// --- Endpoints usados nas sub-fases futuras ---

// Coloca TP/SL nativos reduce-only na posição atual (hedge-mode aware).
// positionIdx: 1 = long, 2 = short (hedge mode).
export function setTradingStop(
  creds: BybitCreds,
  args: {
    symbol: string;
    takeProfit?: string;
    stopLoss?: string;
    positionIdx: 1 | 2;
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

// Envia ordem (market ou limit postOnly para camadas maker).
export function placeOrder(
  creds: BybitCreds,
  args: {
    symbol: string;
    side: "Buy" | "Sell";
    orderType: "Market" | "Limit";
    qty: string;
    price?: string;
    positionIdx: 1 | 2;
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

// Cancela todas as ordens ativas do símbolo (usado em kill switch).
export function cancelAll(creds: BybitCreds, symbol: string) {
  return signedRequest(creds, "POST", "/v5/order/cancel-all", {
    category: "linear",
    symbol,
  });
}
