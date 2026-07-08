// Node 20 (fetch nativo). Mesmo contrato do Cloudflare Worker.
import { createServer } from "node:http";

const HOSTS = {
  testnet: "https://api-testnet.bybit.com",
  mainnet: "https://api.bybit.com",
};
const AUTH = process.env.PROXY_AUTH || "";

createServer(async (req, res) => {
  try {
    if (!AUTH || req.headers["x-proxy-auth"] !== AUTH) {
      res.writeHead(403).end("forbidden"); return;
    }
    const host = HOSTS[String(req.headers["x-bybit-env"] || "mainnet").toLowerCase()];
    if (!host) { res.writeHead(400).end("bad env"); return; }

    const outHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lk = k.toLowerCase();
      if (lk.startsWith("x-bapi-") || lk === "content-type") outHeaders[k] = v;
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
}).listen(8080, () => console.log("bybit-proxy on :8080"));
