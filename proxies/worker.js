// Cloudflare Worker — proxy multi-exchange (Bybit + Bitget).
// Env vars a configurar: PROXY_AUTH (mesmo valor do secret BYBIT_PROXY_AUTH).
//
// Headers do client (idêntico ao vps/server.mjs):
//   X-Proxy-Auth, X-Exchange-Name=bybit|bitget, X-Exchange-Env=testnet|mainnet
//   X-Bybit-Env (alias legado). Bitget demo repassa `paptrading: 1`.

const HOSTS = {
  bybit: {
    testnet: "https://api-testnet.bybit.com",
    mainnet: "https://api.bybit.com",
  },
  bitget: {
    testnet: "https://api.bitget.com",
    mainnet: "https://api.bitget.com",
  },
};

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Access-Control-Allow-Headers": "*",
        },
      });
    }

    const auth = req.headers.get("X-Proxy-Auth") || "";
    if (!env.PROXY_AUTH || auth !== env.PROXY_AUTH) {
      return new Response("forbidden", { status: 403 });
    }

    const exchange = (req.headers.get("X-Exchange-Name") || "bybit").toLowerCase();
    const envName = (req.headers.get("X-Exchange-Env") || req.headers.get("X-Bybit-Env") || "mainnet").toLowerCase();
    const host = HOSTS[exchange]?.[envName];
    if (!host) return new Response(`bad exchange/env: ${exchange}/${envName}`, { status: 400 });

    const inUrl = new URL(req.url);
    const outUrl = host + inUrl.pathname + inUrl.search;

    const outHeaders = new Headers();
    for (const [k, v] of req.headers) {
      const lk = k.toLowerCase();
      if (
        lk.startsWith("x-bapi-") ||
        lk.startsWith("access-") ||
        lk === "content-type" ||
        lk === "paptrading" ||
        lk === "locale"
      ) {
        outHeaders.set(k, v);
      }
    }

    const body = req.method === "GET" || req.method === "HEAD"
      ? undefined
      : await req.arrayBuffer();

    const res = await fetch(outUrl, { method: req.method, headers: outHeaders, body });
    const respHeaders = new Headers();
    const ct = res.headers.get("content-type");
    if (ct) respHeaders.set("content-type", ct);
    respHeaders.set("access-control-allow-origin", "*");
    return new Response(res.body, { status: res.status, headers: respHeaders });
  },
};
