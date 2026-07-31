import { tryToHlSymbol, fromHlSymbol } from "../_shared/hl-symbols.ts";
// Consulta o universe (perp pairs listados) da Hyperliquid num env
// e cruza contra uma lista de símbolos do app (BTCUSDT / SOLUSDT / …).
// Devolve quais estão AUSENTES + sugestões válidas (top por ordem alfabética
// dentro do universe, filtrando as majors mais líquidas conhecidas).
//
// Uso: chamado no vínculo de credencial e no wizard antes do submit, pra
// impedir o silêncio de 4 dias que aconteceu com XRP em testnet.
//
// Público: só lê `/info` (sem assinatura). Retorna erro se input inválido.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

const HL = {
  testnet: "https://api.hyperliquid-testnet.xyz",
  mainnet: "https://api.hyperliquid.xyz",
};

const MAJORS_PREFERIDAS = ["BTC", "ETH", "SOL", "ARB", "AVAX", "LINK", "MATIC", "DOGE", "OP", "ATOM"];

type Env = "testnet" | "mainnet";

// Cache 5min por env pra não martelar o info endpoint.
const cache: Record<Env, { ts: number; assets: string[] } | null> = { testnet: null, mainnet: null };

async function getUniverse(env: Env): Promise<string[]> {
  const c = cache[env];
  if (c && Date.now() - c.ts < 300_000) return c.assets;
  const r = await fetch(`${HL[env]}/info`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "meta" }),
  });
  const j = await r.json().catch(() => ({} as any));
  const universe: any[] = Array.isArray(j?.universe) ? j.universe : [];
  const assets = universe.map((u) => String(u.name)).filter(Boolean);
  cache[env] = { ts: Date.now(), assets };
  return assets;
}

// Tabela explícita (mesma do executor). Sem mapeamento = tratado como ausente.
function toHl(symbol: string): string | null {
  return tryToHlSymbol(symbol);
}
function fromHl(name: string): string {
  return fromHlSymbol(name);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { env, symbols } = (await req.json().catch(() => ({}))) as { env?: Env; symbols?: string[] };
    if (env !== "testnet" && env !== "mainnet") {
      return new Response(JSON.stringify({ error: "env deve ser 'testnet' ou 'mainnet'" }), { status: 400, headers: CORS });
    }
    const list = Array.isArray(symbols) ? symbols.filter((s) => typeof s === "string" && s) : [];
    const universe = await getUniverse(env);
    const universeSet = new Set(universe);
    const faltantes = list.filter((s) => {
      const coin = toHl(s.toUpperCase());
      return !coin || !universeSet.has(coin);
    });
    const nao_mapeados = list.filter((s) => !toHl(s.toUpperCase()));
    // Sugestões: majors preferidas que existem no env, na ordem definida.
    const sugestoes = MAJORS_PREFERIDAS.filter((m) => universeSet.has(m)).map(fromHl);
    return new Response(JSON.stringify({
      ok: faltantes.length === 0,
      env,
      universe,
      universe_size: universe.length,
      faltantes,
      nao_mapeados,
      sugestoes,
    }), { headers: CORS });

  } catch (e: any) {
    return new Response(JSON.stringify({ error: String(e?.message ?? e) }), { status: 500, headers: CORS });
  }
});
