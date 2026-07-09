// ============================================================================
// Bitget adapter — arquivo mantém o nome "bybit-client.ts" e a interface
// Bybit v5 (retCode/result.list/positionIdx/qty...) porque toda a lógica de
// trading (native-exec, engine-tick, close-coin, close-all) foi originalmente
// escrita contra Bybit. Este shim traduz TODAS as chamadas para Bitget V2
// USDT-M futures e devolve JSON no formato Bybit v5, para que o resto do
// código continue funcionando sem mudança.
//
// Endpoints traduzidos:
//   Público:
//     GET  /v5/market/tickers            → /api/v2/mix/market/ticker
//     GET  /v5/market/kline              → /api/v2/mix/market/candles
//     GET  /v5/market/instruments-info   → /api/v2/mix/market/contracts
//   Assinado (via helpers):
//     placeOrder      → /api/v2/mix/order/place-order
//     setTradingStop  → /api/v2/mix/order/place-tpsl-order (2 chamadas: TP + SL)
//     cancelAll       → /api/v2/mix/order/cancel-all-orders
//     getOpenOrders   → /api/v2/mix/order/orders-pending
//     getOrderHistory → /api/v2/mix/order/orders-history
//     walletBalance   → /api/v2/mix/account/accounts
//     getPositionList → /api/v2/mix/position/single-position
//
// Ambientes:
//   mainnet  = api.bitget.com                                 (productType USDT-FUTURES,  marginCoin USDT)
//   testnet  = api.bitget.com + header `paptrading: 1`        (productType SUSDT-FUTURES, marginCoin SUSDT)
// Não existe host separado — o "testnet" é o Demo Trading da Bitget.
// ============================================================================

export type BybitEnv = "testnet" | "mainnet"; // nome preservado; == BitgetEnv
export type BybitCreds = {
  api_key: string;
  api_secret: string;
  api_passphrase: string; // Bitget exige passphrase; Bybit não usava
  env: BybitEnv;
};

const HOST = "https://api.bitget.com";
const PROXY_URL = (globalThis as any).Deno?.env?.get?.("BYBIT_PROXY_URL")?.replace(/\/$/, "") || "";
const PROXY_AUTH = (globalThis as any).Deno?.env?.get?.("BYBIT_PROXY_AUTH") || "";

let _routeLogged = false;
function logRouteOnce() {
  if (_routeLogged) return;
  _routeLogged = true;
  console.log(`[bitget] rota=${PROXY_URL ? `proxy(${new URL(PROXY_URL).host})` : "direto"}`);
}

function productType(env: BybitEnv): string {
  return env === "testnet" ? "SUSDT-FUTURES" : "USDT-FUTURES";
}
function marginCoin(env: BybitEnv): string {
  return env === "testnet" ? "SUSDT" : "USDT";
}

// ── Symbol translator (mainnet = passthrough; testnet/demo usa S<base>SUSDT)
// Ex.: BTCUSDT → SBTCSUSDT, ETHUSDT → SETHSUSDT, 1000BONKUSDT → S1000BONKSUSDT.
// O resto do código continua usando nomes limpos (BTCUSDT etc); só a saída
// pra Bitget e a leitura das respostas passam por aqui.
function toBg(env: BybitEnv, symbol: string): string {
  if (env !== "testnet" || !symbol) return symbol;
  if (symbol.startsWith("S") && symbol.endsWith("SUSDT")) return symbol; // já traduzido
  if (symbol.endsWith("USDT")) return `S${symbol.slice(0, -4)}SUSDT`;
  return symbol;
}
function fromBg(env: BybitEnv, symbol: string): string {
  if (env !== "testnet" || !symbol) return symbol;
  if (symbol.startsWith("S") && symbol.endsWith("SUSDT")) {
    return `${symbol.slice(1, -5)}USDT`;
  }
  return symbol;
}

// ── HTTP core ────────────────────────────────────────────────────────────
// IMPORTANTE: o header `paptrading: 1` só se aplica a endpoints assinados
// (order/place, positions, account, tpsl…). Nos endpoints PÚBLICOS de mercado
// (`/api/v2/mix/market/*`) a Bitget rejeita a consulta quando o header vem —
// retorna 200 com corpo vazio na listagem e `40034 Parameter … does not exist`
// ao filtrar por símbolo (mesmo com SBTCSUSDT válido). Por isso o header é
// opt-in via `signed`: só signedRequestRaw manda paptrading.
async function bitgetHttp(env: BybitEnv, path: string, init: RequestInit = {}, opts: { signed?: boolean } = {}): Promise<Response> {
  logRouteOnce();
  const headers = new Headers(init.headers);
  if (env === "testnet" && opts.signed) headers.set("paptrading", "1");
  if (PROXY_URL) {
    headers.set("X-Exchange-Name", "bitget");
    // Endpoints públicos vão SEMPRE como "mainnet" no proxy — o proxy usa esse
    // header para decidir se injeta `paptrading: 1`, e endpoints /market/*
    // rejeitam esse header (retornam 40034). A distinção demo vs. real nos
    // públicos já está embutida no productType/símbolo (SUSDT-FUTURES/SBTCSUSDT).
    headers.set("X-Exchange-Env", opts.signed ? env : "mainnet");
    if (PROXY_AUTH) headers.set("X-Proxy-Auth", PROXY_AUTH);
    const res = await fetch(PROXY_URL + path, { ...init, headers });
    if (res.status >= 400) {
      const body = await res.clone().text().catch(() => "");
      console.warn(`[bitget] proxy ${env} ${init.method ?? "GET"} ${path} → ${res.status} :: ${body.slice(0,200)}`);
    }
    return res;
  }
  const res = await fetch(HOST + path, { ...init, headers });
  if (res.status >= 400) console.warn(`[bitget] direto ${env} ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}`);
  return res;
}

// ── Interval map Bybit → Bitget granularity ─────────────────────────────
function mapInterval(bybitInterval: string): string {
  const map: Record<string, string> = {
    "1": "1m", "3": "3m", "5": "5m", "15": "15m", "30": "30m",
    "60": "1H", "120": "2H", "240": "4H", "360": "6H", "720": "12H",
    "D": "1D", "W": "1W", "M": "1M",
  };
  return map[bybitInterval] ?? "1m";
}

// ── Public bybitFetch shim ──────────────────────────────────────────────
// Intercepta paths Bybit v5 e devolve Response com JSON em shape Bybit.
export async function bybitFetch(env: BybitEnv, path: string, init: RequestInit = {}): Promise<Response> {
  const [rawPath, rawQs] = path.split("?");
  const qs = new URLSearchParams(rawQs ?? "");
  const symbol = qs.get("symbol") ?? "";
  const bgSym = toBg(env, symbol);

  // /v5/market/tickers?category=linear&symbol=X
  if (rawPath === "/v5/market/tickers") {
    const bitPath = `/api/v2/mix/market/ticker?productType=${productType(env)}&symbol=${bgSym}`;
    const r = await bitgetHttp(env, bitPath);
    const j = await r.json().catch(() => ({} as any));
    const row = Array.isArray(j?.data) ? j.data[0] : (j?.data ?? null);
    const bybitBody = {
      retCode: j?.code === "00000" ? 0 : Number(j?.code ?? -1),
      retMsg: j?.msg ?? "",
      result: {
        list: row ? [{
          symbol,
          lastPrice: String(row.lastPr ?? row.last ?? "0"),
          fundingRate: String(row.fundingRate ?? "0"),
          nextFundingTime: String(row.nextFundingTime ?? row.nextUpdate ?? "0"),
        }] : [],
      },
    };
    return new Response(JSON.stringify(bybitBody), { status: r.status, headers: { "content-type": "application/json" } });
  }

  // /v5/market/kline?category=linear&symbol=X&interval=Y&limit=Z  → shape Bybit (list DESC)
  if (rawPath === "/v5/market/kline") {
    const interval = qs.get("interval") ?? "1";
    const limit = qs.get("limit") ?? "30";
    const gran = mapInterval(interval);
    const bitPath = `/api/v2/mix/market/candles?productType=${productType(env)}&symbol=${bgSym}&granularity=${gran}&limit=${limit}`;
    const r = await bitgetHttp(env, bitPath);
    const j = await r.json().catch(() => ({} as any));
    const rows: any[] = Array.isArray(j?.data) ? j.data : [];
    // Bitget devolve ASC (mais antigo primeiro); Bybit v5 devolve DESC.
    // Cada linha Bitget: [ts, o, h, l, c, baseVol, quoteVol]. Bybit v5: [ts, o, h, l, c, v, turnover].
    const list = rows.slice().reverse().map((c) => [String(c[0]), String(c[1]), String(c[2]), String(c[3]), String(c[4]), String(c[5] ?? "0"), String(c[6] ?? "0")]);
    const bybitBody = {
      retCode: j?.code === "00000" ? 0 : Number(j?.code ?? -1),
      retMsg: j?.msg ?? "",
      result: { symbol, category: "linear", list },
    };
    return new Response(JSON.stringify(bybitBody), { status: r.status, headers: { "content-type": "application/json" } });
  }

  // /v5/market/instruments-info?category=linear&symbol=X
  if (rawPath === "/v5/market/instruments-info") {
    const bitPath = `/api/v2/mix/market/contracts?productType=${productType(env)}&symbol=${bgSym}`;
    const r = await bitgetHttp(env, bitPath);
    const j = await r.json().catch(() => ({} as any));
    const rows: any[] = Array.isArray(j?.data) ? j.data : [];
    const row = rows.find((x) => x.symbol === bgSym) ?? rows[0];
    const list = row ? [{
      symbol,
      lotSizeFilter: {
        // Bitget contract fields → Bybit lotSizeFilter mapping.
        qtyStep: String(row.sizeMultiplier ?? "0.001"),
        minOrderQty: String(row.minTradeNum ?? "0"),
        minNotionalValue: String(row.minTradeUSDT ?? "5"),
      },
    }] : [];
    const bybitBody = {
      retCode: j?.code === "00000" ? 0 : Number(j?.code ?? -1),
      retMsg: j?.msg ?? "",
      result: { list },
    };
    return new Response(JSON.stringify(bybitBody), { status: r.status, headers: { "content-type": "application/json" } });
  }


  // Fallback: bybitFetch chamado com path inesperado. Loga e devolve erro no shape Bybit.
  console.warn(`[bitget] bybitFetch path não mapeado: ${path}`);
  return new Response(JSON.stringify({ retCode: -1, retMsg: `unmapped path ${rawPath}`, result: { list: [] } }), {
    status: 500, headers: { "content-type": "application/json" },
  });
}

// ── safeJson (formato Bybit) ────────────────────────────────────────────
export async function safeJson(res: Response, ctx: string): Promise<any> {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch (e) {
    const snippet = raw.slice(0, 300).replace(/\s+/g, " ");
    console.error(`[bitget] ${ctx} status=${res.status} ct=${res.headers.get("content-type") ?? "?"} body="${snippet}"`);
    return { retCode: -1, retMsg: `parse_error: ${(e as Error).message}`, _httpStatus: res.status, _body: snippet };
  }
}

// ── HMAC-SHA256 base64 (assinatura Bitget) ──────────────────────────────
async function hmacSha256Base64(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  const bytes = new Uint8Array(sig);
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// preSign = timestamp(ms) + method(UPPER) + requestPath + queryString + body
async function signedRequestRaw(
  creds: BybitCreds,
  method: "GET" | "POST",
  path: string,
  params: Record<string, unknown>,
): Promise<any> {
  const ts = Date.now().toString();
  let requestPath = path;
  let body = "";
  if (method === "GET") {
    const entries = Object.entries(params).filter(([, v]) => v != null && v !== "");
    const q = new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString();
    if (q) requestPath = `${path}?${q}`;
  } else {
    body = JSON.stringify(params);
  }
  const preSign = ts + method + requestPath + body;
  const sign = await hmacSha256Base64(creds.api_secret, preSign);
  const res = await bitgetHttp(creds.env, requestPath, {
    method,
    headers: {
      "ACCESS-KEY": creds.api_key,
      "ACCESS-SIGN": sign,
      "ACCESS-TIMESTAMP": ts,
      "ACCESS-PASSPHRASE": creds.api_passphrase,
      "Content-Type": "application/json",
      "locale": "en-US",
    },
    body: method === "POST" ? body : undefined,
  }, { signed: true });
  return await safeJson(res, `signed ${method} ${path}`);
}

// Devolve resposta em shape Bybit: retCode 0 = ok. Auth codes preservam bit exato
// pra isAuthError conseguir mapear (10003/10004/etc). Bitget usa strings numéricas.
function toBybitShape(j: any, extraResult?: any): any {
  const code = j?.code;
  const bitRc = typeof code === "string" ? parseInt(code) || -1 : (typeof code === "number" ? code : -1);
  const retCode = code === "00000" ? 0 : bitRc;
  return {
    retCode,
    retMsg: j?.msg ?? "",
    result: extraResult ?? j?.data ?? {},
  };
}

// ============================================================================
// SIGNED HELPERS — devolvem shape Bybit v5 esperado pelo native-exec
// ============================================================================

// Bybit positionIdx → Bitget hedge params.
//   0 = one-way; 1 = long hedge; 2 = short hedge
// Em Bitget V2: em hedge mode manda-se holdSide + tradeSide.
// Em one-way: só tradeSide (open ao abrir, close com reduceOnly ao fechar).
function hedgeParams(
  side: "Buy" | "Sell",
  positionIdx: 0 | 1 | 2,
  reduceOnly: boolean | undefined,
): { bitSide: "buy" | "sell"; tradeSide: "open" | "close"; holdSide?: "long" | "short" } {
  const bitSide = side === "Buy" ? "buy" : "sell";
  if (positionIdx === 0) {
    // one-way: reduceOnly determina open vs close
    return { bitSide, tradeSide: reduceOnly ? "close" : "open" };
  }
  // hedge
  const holdSide: "long" | "short" = positionIdx === 1 ? "long" : "short";
  // Abrir long = buy+open com holdSide=long; fechar long = sell+close com holdSide=long
  // Abrir short = sell+open com holdSide=short; fechar short = buy+close com holdSide=short
  const opening = (holdSide === "long" && bitSide === "buy") || (holdSide === "short" && bitSide === "sell");
  const tradeSide: "open" | "close" = opening && !reduceOnly ? "open" : "close";
  return { bitSide, tradeSide, holdSide };
}

// timeInForce Bybit → Bitget force.
function mapForce(tif?: "GTC" | "IOC" | "FOK" | "PostOnly", orderType: "Market" | "Limit" = "Limit"): string {
  if (!tif) return orderType === "Market" ? "gtc" : "gtc";
  const m: Record<string, string> = { GTC: "gtc", IOC: "ioc", FOK: "fok", PostOnly: "post_only" };
  return m[tif] ?? "gtc";
}

export async function placeOrder(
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
  const { bitSide, tradeSide, holdSide } = hedgeParams(args.side, args.positionIdx, args.reduceOnly);
  const payload: Record<string, unknown> = {
    symbol: toBg(creds.env, args.symbol),
    productType: productType(creds.env),
    marginMode: "crossed",
    marginCoin: marginCoin(creds.env),
    size: args.qty,
    side: bitSide,
    tradeSide,
    orderType: args.orderType === "Market" ? "market" : "limit",
    force: mapForce(args.timeInForce, args.orderType),
    reduceOnly: args.reduceOnly ? "YES" : "NO",
  };
  if (holdSide) payload.holdSide = holdSide;
  if (args.price) payload.price = args.price;
  if (args.orderLinkId) payload.clientOid = args.orderLinkId;

  const j = await signedRequestRaw(creds, "POST", "/api/v2/mix/order/place-order", payload);
  return toBybitShape(j);
}

export async function setLeverage(
  creds: BybitCreds,
  args: {
    symbol: string;
    positionIdx: 0 | 1 | 2;
    leverage: number | string;
  },
) {
  const leverage = Math.max(1, Math.min(125, Math.floor(Number(args.leverage) || 1)));
  const holdSide = args.positionIdx === 2 ? "short" : args.positionIdx === 1 ? "long" : undefined;
  const payload: Record<string, unknown> = {
    symbol: toBg(creds.env, args.symbol),
    productType: productType(creds.env),
    marginCoin: marginCoin(creds.env),
    leverage: String(leverage),
  };
  if (holdSide) payload.holdSide = holdSide;
  const j = await signedRequestRaw(creds, "POST", "/api/v2/mix/account/set-leverage", payload);
  return toBybitShape(j);
}

// setTradingStop (Bybit): TP + SL numa chamada.
// Bitget V2: duas chamadas em /api/v2/mix/order/place-tpsl-order — planType=profit_plan e loss_plan.
export async function setTradingStop(
  creds: BybitCreds,
  args: {
    symbol: string;
    positionIdx: 0 | 1 | 2;
    takeProfit?: string;
    stopLoss?: string;
    tpTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
    slTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
  },
) {
  const holdSide: "long" | "short" = args.positionIdx === 2 ? "short" : "long";
  // Bitget triggerType: mark_price ou fill_price. LastPrice bybit ≈ fill_price bitget.
  const trig = (b?: string): "mark_price" | "fill_price" =>
    b === "MarkPrice" || b === "IndexPrice" ? "mark_price" : "fill_price";
  const base = {
    marginCoin: marginCoin(creds.env),
    productType: productType(creds.env),
    symbol: toBg(creds.env, args.symbol),
    holdSide,
  };
  const calls: Promise<any>[] = [];
  const tpVal = parseFloat(args.takeProfit ?? "0");
  if (tpVal > 0) {
    calls.push(signedRequestRaw(creds, "POST", "/api/v2/mix/order/place-tpsl-order", {
      ...base,
      planType: "profit_plan",
      triggerType: trig(args.tpTriggerBy),
      triggerPrice: args.takeProfit,
    }));
  }
  const slVal = parseFloat(args.stopLoss ?? "0");
  if (slVal > 0) {
    calls.push(signedRequestRaw(creds, "POST", "/api/v2/mix/order/place-tpsl-order", {
      ...base,
      planType: "loss_plan",
      triggerType: trig(args.slTriggerBy),
      triggerPrice: args.stopLoss,
    }));
  }
  if (!calls.length) return { retCode: 0, retMsg: "no-op (tp e sl ambos = 0)", result: {} };
  const results = await Promise.all(calls);
  // Sucesso = todos code === "00000".
  const bad = results.find((r) => r?.code !== "00000");
  if (bad) return toBybitShape(bad);
  return { retCode: 0, retMsg: "", result: { list: results.map((r) => r?.data ?? {}) } };
}

export async function cancelAll(creds: BybitCreds, symbol: string) {
  const j = await signedRequestRaw(creds, "POST", "/api/v2/mix/order/cancel-all-orders", {
    symbol: toBg(creds.env, symbol),
    productType: productType(creds.env),
    marginCoin: marginCoin(creds.env),
  });
  return toBybitShape(j);
}

// Bitget states → Bybit orderStatus (só o suficiente pro reconcile em native-exec).
function mapBitgetOrderState(state: string | undefined | null): string {
  const s = String(state ?? "").toLowerCase();
  if (s === "canceled" || s === "cancelled") return "Cancelled";
  if (s === "filled" || s === "full-fill" || s === "full_fill") return "Filled";
  if (s === "partially_filled" || s === "partial-fill" || s === "partial_fill") return "PartiallyFilled";
  if (s === "live" || s === "new" || s === "pending") return "New";
  if (s === "rejected") return "Rejected";
  if (s === "expired") return "Deactivated";
  return state ?? "";
}

export async function getOpenOrders(creds: BybitCreds, symbol: string) {
  const j = await signedRequestRaw(creds, "GET", "/api/v2/mix/order/orders-pending", {
    symbol: toBg(creds.env, symbol),
    productType: productType(creds.env),
  });
  const rows: any[] = j?.data?.entrustedList ?? j?.data?.orderList ?? j?.data ?? [];
  const list = (Array.isArray(rows) ? rows : []).map((o) => ({
    orderLinkId: o.clientOid ?? o.clientOId ?? "",
    orderId: o.orderId ?? "",
    orderStatus: mapBitgetOrderState(o.state ?? o.status),
    symbol: fromBg(creds.env, o.symbol ?? "") || symbol,
    side: o.side === "buy" ? "Buy" : "Sell",
    price: String(o.price ?? "0"),
    qty: String(o.size ?? o.qty ?? "0"),
  }));
  const shape = toBybitShape(j, { list });
  return shape;
}

export async function getOrderHistory(creds: BybitCreds, symbol: string) {
  const j = await signedRequestRaw(creds, "GET", "/api/v2/mix/order/orders-history", {
    symbol: toBg(creds.env, symbol),
    productType: productType(creds.env),
    limit: "50",
  });
  const rows: any[] = j?.data?.entrustedList ?? j?.data?.orderList ?? j?.data ?? [];
  const list = (Array.isArray(rows) ? rows : []).map((o) => ({
    orderLinkId: o.clientOid ?? o.clientOId ?? "",
    orderId: o.orderId ?? "",
    orderStatus: mapBitgetOrderState(o.state ?? o.status),
    symbol: fromBg(creds.env, o.symbol ?? "") || symbol,
    side: o.side === "buy" ? "Buy" : "Sell",
    price: String(o.price ?? "0"),
    qty: String(o.size ?? o.qty ?? "0"),
  }));
  return toBybitShape(j, { list });
}

// walletBalance: retorna number|null (equity USDT/SUSDT), como na versão Bybit.
export async function walletBalance(creds: BybitCreds): Promise<number | null> {
  const j = await signedRequestRaw(creds, "GET", "/api/v2/mix/account/accounts", {
    productType: productType(creds.env),
  });
  if (j?.code && j.code !== "00000") return null;
  const rows: any[] = Array.isArray(j?.data) ? j.data : [];
  const row = rows.find((r) => r?.marginCoin === marginCoin(creds.env)) ?? rows[0];
  const eq = parseFloat(row?.accountEquity ?? row?.equity ?? "");
  return Number.isFinite(eq) ? eq : null;
}

// getPositionList: shape Bybit — {result:{list:[{positionIdx,size,avgPrice,curRealisedPnl,side,...}]}}
export async function getPositionList(creds: BybitCreds, symbol: string) {
  const j = await signedRequestRaw(creds, "GET", "/api/v2/mix/position/single-position", {
    symbol: toBg(creds.env, symbol),
    productType: productType(creds.env),
    marginCoin: marginCoin(creds.env),
  });
  const rows: any[] = Array.isArray(j?.data) ? j.data : [];
  const list = rows
    .filter((p) => parseFloat(p?.total ?? p?.size ?? "0") > 0)
    .map((p) => {
      const holdSide = String(p?.holdSide ?? "").toLowerCase();
      // Se holdSide vazio → one-way; positionIdx = 0.
      const positionIdx: 0 | 1 | 2 = !holdSide ? 0 : (holdSide === "short" ? 2 : 1);
      const sideBybit = holdSide === "short" ? "Sell" : "Buy";
      // achievedProfits = PnL realizado acumulado neste ciclo de posição.
      const realized = parseFloat(p?.achievedProfits ?? p?.realisedPnl ?? p?.realizedPL ?? "0");
      return {
        symbol,
        positionIdx,
        side: sideBybit,
        size: String(p?.total ?? p?.size ?? "0"),
        avgPrice: String(p?.openPriceAvg ?? p?.averageOpenPrice ?? p?.avgPrice ?? "0"),
        curRealisedPnl: String(Number.isFinite(realized) ? realized : 0),
        unrealisedPnl: String(p?.unrealizedPL ?? p?.unrealisedPnl ?? "0"),
        leverage: String(p?.leverage ?? "1"),
      };
    });
  return toBybitShape(j, { list });
}

// getLastClosedPnl: busca o PnL líquido da última posição fechada do (symbol, holdSide).
// Bitget V2 endpoint: /api/v2/mix/position/history-position
// Retorna `netProfit` (PnL líquido, já com taxas). Se holdSide não informado, pega a mais recente.
export async function getLastClosedPnl(
  creds: BybitCreds, symbol: string, holdSide?: "long" | "short"
): Promise<number | null> {
  try {
    const j = await signedRequestRaw(creds, "GET", "/api/v2/mix/position/history-position", {
      symbol: toBg(creds.env, symbol),
      productType: productType(creds.env),
      limit: "20",
    });
    const list: any[] = Array.isArray(j?.data?.list) ? j.data.list : (Array.isArray(j?.data) ? j.data : []);
    if (list.length === 0) return null;
    // Ordena por utime desc (mais recente primeiro) — a API costuma devolver DESC, mas garantimos
    const sorted = list.slice().sort((a, b) => Number(b?.utime ?? b?.ctime ?? 0) - Number(a?.utime ?? a?.ctime ?? 0));
    const match = holdSide
      ? sorted.find((r) => String(r?.holdSide ?? "").toLowerCase() === holdSide)
      : sorted[0];
    if (!match) return null;
    const net = parseFloat(match?.netProfit ?? match?.pnl ?? match?.totalProfit ?? "");
    return Number.isFinite(net) ? net : null;
  } catch (e) {
    console.warn(`[bitget] getLastClosedPnl ${symbol} falhou:`, (e as Error).message);
    return null;
  }
}

// Funding info (público, usado pelo engine).
export async function getFundingInfo(env: BybitEnv, symbol: string): Promise<{ fundingRate: number; nextFundingTime: number }> {
  const r = await bitgetHttp(env, `/api/v2/mix/market/ticker?productType=${productType(env)}&symbol=${toBg(env, symbol)}`);
  const j = await r.json().catch(() => ({} as any));
  const row = Array.isArray(j?.data) ? j.data[0] : (j?.data ?? null);
  return {
    fundingRate: parseFloat(row?.fundingRate ?? "0") || 0,
    nextFundingTime: parseInt(row?.nextFundingTime ?? row?.nextUpdate ?? "0") || 0,
  };
}
