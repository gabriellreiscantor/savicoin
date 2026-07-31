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

import { withExecRetry } from "./exec-errors.ts";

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
      // retCode=-2 = asset AUSENTE do universe (não é transitório — HL testnet
      // simplesmente não lista o par). O chamador (getInstrumentInfo) trata como
      // null e pausa a moeda com mensagem clara. retCode=-1 fica reservado para
      // erros transitórios de rede/proxy.
      const bybitBody = { retCode: -2, retMsg: `hyperliquid: ${coin} não listado em ${env} (universe não contém o asset)`, result: { list: [] } };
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
// SIGNED / TRADING — FASE 2 (assinatura EIP-712 integrada)
// ============================================================================
// Todas as ações mutantes assinam via signL1Action e chamam POST /exchange.
// Retornam retCode Bybit-shape: 0 = ok, -1 = erro (mapear pra pauseCoin).
// ============================================================================

// ── Format helpers (item 8) ─────────────────────────────────────────────────
// HL: preço com máx 5 significant figures E máx (6 - szDecimals) decimais para
// perps. Size arredondado para szDecimals (piso).
export function formatHlSize(size: number, szDecimals: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0";
  const step = Math.pow(10, -szDecimals);
  const floored = Math.floor(size / step) * step;
  return floored.toFixed(Math.max(0, szDecimals));
}

export function formatHlPrice(px: number, szDecimals: number): string {
  if (!Number.isFinite(px) || px <= 0) return "0";
  const maxDecimals = Math.max(0, 6 - szDecimals);
  // Preços ≥ 100000 já têm 5+ sig figs em inteiro; HL aceita inteiros direto.
  let n: number;
  if (px >= 100000) {
    n = Math.round(px);
  } else {
    // Round para 5 sig figs
    const magnitude = Math.floor(Math.log10(px));
    const factor = Math.pow(10, 4 - magnitude); // 5 sig figs
    n = Math.round(px * factor) / factor;
  }
  // Clamp para máx decimals
  const clampFactor = Math.pow(10, maxDecimals);
  n = Math.round(n * clampFactor) / clampFactor;
  let out = n.toFixed(maxDecimals);
  if (out.includes(".")) out = out.replace(/0+$/, "").replace(/\.$/, "");
  return out;
}

async function getAssetIdx(env: BybitEnv, coin: string): Promise<{ idx: number; asset: MetaAsset | null }> {
  const assets = await getMeta(env);
  const idx = assets.findIndex((a) => a.name === coin);
  return { idx, asset: idx >= 0 ? assets[idx] : null };
}

async function signedExchange(creds: BybitCreds, action: any) {
  const { signL1Action } = await import("./hl-sign.ts");
  const nonce = Date.now();
  const isMainnet = creds.env === "mainnet";
  const sig = signL1Action(creds.api_key, action, nonce, null, isMainnet, null);
  const body = { action, nonce, signature: sig, vaultAddress: null };
  const r = await hlPost(creds.env, "/exchange", body);
  const j = await r.json().catch(() => ({} as any));
  return { status: j?.status, body: j };
}

// ── placeOrder (item 3) ────────────────────────────────────────────────────
// Market = IOC com slippage agressiva (default HL). Limit PostOnly = "Alo".
// Re-fetch mark imediatamente antes pra evitar preço stale.
//
// RETRY (item 2): a janela pós network-upgrade da HL devolve
// "Only post-only orders allowed…". Isso é TRANSITÓRIO — retenta com backoff
// 2s/5s/10s dentro do mesmo tick. Nunca retenta erro de auth/fatal.
export async function placeOrder(
  creds: BybitCreds,
  args: {
    symbol: string; side: "Buy" | "Sell"; orderType: "Market" | "Limit";
    qty: string; price?: string; positionIdx: 0 | 1 | 2;
    reduceOnly?: boolean; timeInForce?: "GTC" | "IOC" | "FOK" | "PostOnly";
    orderLinkId?: string;
  },
) {
  return await withExecRetry(`placeOrder ${args.symbol} ${args.side} ${args.orderType}`, () => placeOrderOnce(creds, args));
}

async function placeOrderOnce(
  creds: BybitCreds,
  args: {
    symbol: string; side: "Buy" | "Sell"; orderType: "Market" | "Limit";
    qty: string; price?: string; positionIdx: 0 | 1 | 2;
    reduceOnly?: boolean; timeInForce?: "GTC" | "IOC" | "FOK" | "PostOnly";
    orderLinkId?: string;
  },
) {
  try {
    const coin = toHl(args.symbol);
    const { idx, asset } = await getAssetIdx(creds.env, coin);
    if (idx < 0 || !asset) return { retCode: -1, retMsg: `asset ${coin} não encontrado`, result: {} };
    const isBuy = args.side === "Buy";
    let priceNum: number;
    if (args.orderType === "Market") {
      // Re-fetch mark AGORA (nada de cache 6h — item 8).
      const mark = await getMarkPrice(creds.env, coin);
      if (mark == null || mark <= 0) return { retCode: -1, retMsg: `sem mark price para ${coin}`, result: {} };
      const slip = 0.05; // 5% tolerância — IOC agressivo padrão HL
      priceNum = isBuy ? mark * (1 + slip) : mark * (1 - slip);
    } else {
      priceNum = parseFloat(args.price ?? "0");
      if (!priceNum || priceNum <= 0) return { retCode: -1, retMsg: "limit sem preço válido", result: {} };
    }
    const p = formatHlPrice(priceNum, asset.szDecimals);
    const s = formatHlSize(parseFloat(args.qty), asset.szDecimals);
    if (parseFloat(s) <= 0) return { retCode: -1, retMsg: `size formatado zerou (${args.qty} → ${s})`, result: {} };
    let tif: "Alo" | "Ioc" | "Gtc";
    if (args.orderType === "Market") tif = "Ioc";
    else if (args.timeInForce === "PostOnly") tif = "Alo";
    else if (args.timeInForce === "IOC" || args.timeInForce === "FOK") tif = "Ioc";
    else tif = "Gtc";
    const orderReq: any = {
      a: idx,
      b: isBuy,
      p,
      s,
      r: !!args.reduceOnly,
      t: { limit: { tif } },
    };
    const action = { type: "order", orders: [orderReq], grouping: "na" };
    const { status, body } = await signedExchange(creds, action);
    if (status !== "ok") {
      return { retCode: -1, retMsg: `hyperliquid order: ${JSON.stringify(body).slice(0, 240)}`, result: body };
    }
    const statuses = body?.response?.data?.statuses ?? [];
    const st = statuses[0];
    if (!st) return { retCode: -1, retMsg: `resposta sem status`, result: body };
    if (typeof st === "object" && "error" in st) {
      return { retCode: -1, retMsg: `hyperliquid: ${st.error}`, result: body };
    }
    const filled = (st as any).filled;
    const resting = (st as any).resting;
    const oid = String(filled?.oid ?? resting?.oid ?? "");
    return {
      retCode: 0, retMsg: filled ? "filled" : "resting",
      result: {
        orderId: oid,
        orderLinkId: args.orderLinkId ?? "",
        raw: body,
        _hl_status: st,
      },
    };
  } catch (e: any) {
    return { retCode: -1, retMsg: `placeOrder exception: ${String(e?.message ?? e).slice(0, 200)}`, result: {} };
  }
}

// ── setLeverage (já validado na testnet ✅) ─────────────────────────────────
export async function setLeverage(creds: BybitCreds, args: { symbol: string; positionIdx: 0 | 1 | 2; leverage: number | string }) {
  try {
    const coin = toHl(args.symbol);
    const { idx } = await getAssetIdx(creds.env, coin);
    if (idx < 0) return { retCode: -1, retMsg: `hyperliquid: asset ${coin} não encontrado no universe`, result: {} };
    const lev = Math.max(1, Math.floor(Number(args.leverage) || 1));
    const action = { type: "updateLeverage", asset: idx, isCross: true, leverage: lev };
    const { status, body } = await signedExchange(creds, action);
    if (status === "ok") return { retCode: 0, retMsg: "updateLeverage ok", result: body };
    return { retCode: -1, retMsg: `hyperliquid updateLeverage: ${JSON.stringify(body).slice(0, 200)}`, result: body };
  } catch (e: any) {
    return { retCode: -1, retMsg: `updateLeverage exception: ${String(e?.message ?? e).slice(0, 200)}`, result: {} };
  }
}

// ── setTradingStop → trigger orders reduce-only (item 6) ────────────────────
// Emite TP/SL como trigger orders. Cancela triggers antigos da moeda ANTES
// (grid move o TP após cada SO, então re-postagem é obrigatória).
export async function setTradingStop(creds: BybitCreds, args: {
  symbol: string; positionIdx: 0 | 1 | 2;
  takeProfit?: string; stopLoss?: string;
  tpTriggerBy?: string; slTriggerBy?: string;
}) {
  return await withExecRetry(`setTradingStop ${args.symbol}`, () => setTradingStopOnce(creds, args));
}

async function setTradingStopOnce(creds: BybitCreds, args: {
  symbol: string; positionIdx: 0 | 1 | 2;
  takeProfit?: string; stopLoss?: string;
  tpTriggerBy?: string; slTriggerBy?: string;
}) {
  try {
    if (!creds.wallet_address) return { retCode: -1, retMsg: "wallet_address ausente", result: {} };
    const coin = toHl(args.symbol);
    const { idx, asset } = await getAssetIdx(creds.env, coin);
    if (idx < 0 || !asset) return { retCode: -1, retMsg: `asset ${coin} não encontrado`, result: {} };

    // Descobre posição corrente pra saber lado/size.
    const pr = await hlPost(creds.env, "/info", { type: "clearinghouseState", user: creds.wallet_address });
    const pj = await pr.json().catch(() => ({} as any));
    const positions: any[] = Array.isArray(pj?.assetPositions) ? pj.assetPositions : [];
    const pos = positions.find((x) => x?.position?.coin === coin)?.position;
    const szi = pos ? parseFloat(pos.szi ?? "0") : 0;
    if (!pos || szi === 0) return { retCode: 0, retMsg: "sem posição — TP/SL não postado", result: {} };
    const isLong = szi > 0;
    const size = Math.abs(szi);
    const sizeStr = formatHlSize(size, asset.szDecimals);

    // Cancela triggers reduce-only antigos dessa moeda.
    const openR = await hlPost(creds.env, "/info", { type: "openOrders", user: creds.wallet_address });
    const openJ = await openR.json().catch(() => [] as any);
    const openArr: any[] = Array.isArray(openJ) ? openJ : [];
    const existing = openArr.filter((o) => {
      if (o?.coin !== coin) return false;
      const t = String(o?.orderType ?? "").toLowerCase();
      const ro = o?.reduceOnly === true || o?.isReduceOnly === true;
      return ro || t.includes("trigger") || t.includes("stop") || t.includes("take");
    });
    if (existing.length) {
      const cancels = existing.map((o) => ({ a: idx, o: Number(o.oid) })).filter((c) => Number.isFinite(c.o) && c.o > 0);
      if (cancels.length) {
        await signedExchange(creds, { type: "cancel", cancels });
      }
    }

    // Trigger fecha a posição: long → sell (b=false); short → buy (b=true).
    const closeIsBuy = !isLong;
    const orders: any[] = [];
    const tp = args.takeProfit ? parseFloat(args.takeProfit) : 0;
    const sl = args.stopLoss ? parseFloat(args.stopLoss) : 0;
    if (tp > 0) {
      const px = formatHlPrice(tp, asset.szDecimals);
      orders.push({
        a: idx, b: closeIsBuy, p: px, s: sizeStr, r: true,
        t: { trigger: { isMarket: true, triggerPx: px, tpsl: "tp" } },
      });
    }
    if (sl > 0) {
      const px = formatHlPrice(sl, asset.szDecimals);
      orders.push({
        a: idx, b: closeIsBuy, p: px, s: sizeStr, r: true,
        t: { trigger: { isMarket: true, triggerPx: px, tpsl: "sl" } },
      });
    }
    if (orders.length === 0) return { retCode: 0, retMsg: "sem tp/sl válidos", result: {} };
    const action = { type: "order", orders, grouping: "positionTpsl" };
    const { status, body } = await signedExchange(creds, action);
    if (status !== "ok") return { retCode: -1, retMsg: `trigger: ${JSON.stringify(body).slice(0, 200)}`, result: body };
    // Confirma que nenhum sub-status trouxe erro.
    const sts = body?.response?.data?.statuses ?? [];
    const err = sts.find((s: any) => s && typeof s === "object" && "error" in s);
    if (err) return { retCode: -1, retMsg: `trigger: ${err.error}`, result: body };
    return { retCode: 0, retMsg: `${orders.length} trigger(s) postado(s)`, result: body };
  } catch (e: any) {
    return { retCode: -1, retMsg: `setTradingStop exception: ${String(e?.message ?? e).slice(0, 200)}`, result: {} };
  }
}

// ── cancelAll (item 4) ─────────────────────────────────────────────────────
// Lista openOrders da moeda e envia batch cancel.
export async function cancelAll(creds: BybitCreds, symbol: string) {
  try {
    if (!creds.wallet_address) return { retCode: 0, retMsg: "sem wallet", result: {} };
    const coin = toHl(symbol);
    const { idx } = await getAssetIdx(creds.env, coin);
    if (idx < 0) return { retCode: -1, retMsg: `asset ${coin} não encontrado`, result: {} };
    const r = await hlPost(creds.env, "/info", { type: "openOrders", user: creds.wallet_address });
    const j = await r.json().catch(() => [] as any);
    const rows: any[] = Array.isArray(j) ? j : [];
    const own = rows.filter((o) => o?.coin === coin);
    if (own.length === 0) return { retCode: 0, retMsg: "sem ordens abertas", result: {} };
    const cancels = own.map((o) => ({ a: idx, o: Number(o.oid) })).filter((c) => Number.isFinite(c.o) && c.o > 0);
    if (cancels.length === 0) return { retCode: 0, retMsg: "sem oids válidos", result: {} };
    const { status, body } = await signedExchange(creds, { type: "cancel", cancels });
    if (status !== "ok") return { retCode: -1, retMsg: `cancel: ${JSON.stringify(body).slice(0, 200)}`, result: body };
    return { retCode: 0, retMsg: `${cancels.length} cancel(s)`, result: body };
  } catch (e: any) {
    return { retCode: -1, retMsg: `cancelAll exception: ${String(e?.message ?? e).slice(0, 200)}`, result: {} };
  }
}

// ── getUserFunding (item 5) ────────────────────────────────────────────────
// Retorna soma de funding pago (usd) da moeda desde `sinceMs`. Positivo = usuário pagou.
// HL: userFunding entry.delta é ganho do usuário (positivo = recebeu). Convertemos
// pra "lucro" (soma direto no lucro_moeda: negativo se pagou, positivo se recebeu).
export async function getUserFunding(creds: BybitCreds, symbol: string, sinceMs: number): Promise<number> {
  if (!creds.wallet_address) return 0;
  const coin = toHl(symbol);
  const r = await hlPost(creds.env, "/info", {
    type: "userFunding",
    user: creds.wallet_address,
    startTime: sinceMs,
  });
  const j = await r.json().catch(() => [] as any);
  const rows: any[] = Array.isArray(j) ? j : [];
  let sum = 0;
  for (const row of rows) {
    if (row?.delta?.coin !== coin) continue;
    // usdc: valor pago pelo usuário; sinal invertido pra virar "resultado".
    const usdc = parseFloat(row?.delta?.usdc ?? "0");
    if (Number.isFinite(usdc)) sum += -usdc;
  }
  return sum;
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
  sinceMs?: number,
): Promise<number | null> {
  if (!creds.wallet_address) return null;
  const coin = toHl(symbol);
  // Prefer userFillsByTime quando temos janela do ciclo — pega TODOS os fills desde
  // o open, evitando a heurística frágil de "para no primeiro pnl=0" (que perdia
  // TPs quando o fill final vinha em duas ordens, casando +$0.00 no ordens_log).
  const body: any = sinceMs && sinceMs > 0
    ? { type: "userFillsByTime", user: creds.wallet_address, startTime: Math.floor(sinceMs) }
    : { type: "userFills", user: creds.wallet_address };
  const r = await hlPost(creds.env, "/info", body);
  const j = await r.json().catch(() => [] as any);
  const fills: any[] = Array.isArray(j) ? j : [];
  const own = fills.filter((f) => f?.coin === coin);
  if (own.length === 0) return null;
  let sum = 0;
  let any = false;
  for (const f of own) {
    const pnl = parseFloat(f?.closedPnl ?? "0");
    if (Number.isFinite(pnl) && pnl !== 0) { sum += pnl; any = true; }
  }
  // Se não temos janela e a heurística legada seria preferível para o "último ciclo",
  // ainda assim retornamos a soma acumulada — o caller controla a janela via sinceMs.
  return any ? sum : (sinceMs ? 0 : null);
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
