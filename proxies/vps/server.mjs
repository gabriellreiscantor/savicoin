// Node 20 (fetch nativo). Proxy multi-exchange.
// Headers do client:
//   X-Proxy-Auth: <PROXY_AUTH>              shared secret
//   X-Exchange-Name: bybit | bitget         (default: bybit — retro-compat)
//   X-Exchange-Env:  testnet | mainnet      define host destino
//   X-Bybit-Env:     alias legado de X-Exchange-Env (Bybit only)
//   paptrading: 1                           (Bitget demo trading — repassado)
//   ACCESS-* / X-BAPI-* / Content-Type      repassados
import { createServer } from "node:http";

const HOSTS = {
  bybit: {
    testnet: "https://api-testnet.bybit.com",
    mainnet: "https://api.bybit.com",
  },
  bitget: {
    // Bitget demo trading usa MESMO host + header `paptrading: 1`.
    testnet: "https://api.bitget.com",
    mainnet: "https://api.bitget.com",
  },
};
const AUTH = process.env.PROXY_AUTH || "";

createServer(async (req, res) => {
  try {
    if (!AUTH || req.headers["x-proxy-auth"] !== AUTH) {
      res.writeHead(403).end("forbidden"); return;
    }
    const exchange = String(req.headers["x-exchange-name"] || "bybit").toLowerCase();
    const envHeader = req.headers["x-exchange-env"] || req.headers["x-bybit-env"] || "mainnet";
    const env = String(envHeader).toLowerCase();
    const host = HOSTS[exchange]?.[env];
    if (!host) { res.writeHead(400).end(`bad exchange/env: ${exchange}/${env}`); return; }

    const outHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lk = k.toLowerCase();
      // repassa headers de assinatura Bybit, Bitget/OKX e content-type
      if (
        lk.startsWith("x-bapi-") ||
        lk.startsWith("access-") ||
        lk === "content-type" ||
        lk === "paptrading" ||
        lk === "locale"
      ) {
        outHeaders[k] = v;
      }
    }
    let body;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      body = Buffer.concat(chunks);
    }
    const r = await fetch(host + req.url, { method: req.method, headers: outHeaders, body });
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json" });
    const buf = Buffer.from(await r.arrayBuffer());
    res.end(buf);
  } catch (e) {
    res.writeHead(502).end(String(e));
  }
}).listen(8080, () => console.log("exchange-proxy on :8080"));
