// Cloudflare Worker — Bybit proxy.
// Deploy: `wrangler deploy` (ou cola no dashboard → Workers & Pages → Create).
// Env vars a configurar no Worker:
//   PROXY_AUTH  → mesma string do secret BYBIT_PROXY_AUTH da edge function.
//
// Ressalva importante (avaliar após testar):
// Workers rodam no colo mais próximo do caller. Se a edge function do
// Supabase estiver na mesma região que já é bloqueada pelo CloudFront da
// Bybit, o Worker pode responder 403 também. Se acontecer, apontar
// BYBIT_PROXY_URL para o compose em vps/ (região à sua escolha).

const HOSTS = {
  testnet: "https://api-testnet.bybit.com",
  mainnet: "https://api.bybit.com",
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

    // Auth
    const auth = req.headers.get("X-Proxy-Auth") || "";
    if (!env.PROXY_AUTH || auth !== env.PROXY_AUTH) {
      return new Response("forbidden", { status: 403 });
    }

    // Env → host
    const bybitEnv = (req.headers.get("X-Bybit-Env") || "mainnet").toLowerCase();
    const host = HOSTS[bybitEnv];
    if (!host) return new Response("bad env", { status: 400 });

    // Repassa path + query originais
    const inUrl = new URL(req.url);
    const outUrl = host + inUrl.pathname + inUrl.search;

    // Repassa headers Bybit, remove os do proxy
    const outHeaders = new Headers();
    for (const [k, v] of req.headers) {
      const lk = k.toLowerCase();
      if (lk.startsWith("x-bapi-") || lk === "content-type") outHeaders.set(k, v);
    }

    const body = req.method === "GET" || req.method === "HEAD"
      ? undefined
      : await req.arrayBuffer();

    const res = await fetch(outUrl, { method: req.method, headers: outHeaders, body });
    // devolve status + body cru
    const respHeaders = new Headers();
    const ct = res.headers.get("content-type");
    if (ct) respHeaders.set("content-type", ct);
    respHeaders.set("access-control-allow-origin", "*");
    return new Response(res.body, { status: res.status, headers: respHeaders });
  },
};
