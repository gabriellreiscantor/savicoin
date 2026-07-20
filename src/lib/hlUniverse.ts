// Universe da Hyperliquid (perp pairs listados) cacheado no cliente.
// Simulação/wizard/SaviSetup usam MAINNET como referência (é onde o dinheiro real vai
// rodar depois). Portfólios com credencial vinculada usam o env da credencial.
//
// Fonte: edge `hl-universe-check` → { universe: string[] } (nomes puros: BTC, ETH, SOL...).
// Cache: 24h em localStorage + memória do módulo (evita refetch entre montagens).

import { useEffect, useState } from "react";
import { callEdge } from "@/lib/edge";

export type HlEnv = "mainnet" | "testnet";

const TTL_MS = 24 * 60 * 60 * 1000;
const LS_KEY = (env: HlEnv) => `hl_universe_${env}_v1`;

type CachedUniverse = { ts: number; assets: string[] };
type UniverseState = { assets: Set<string>; sugestoes: string[]; loading: boolean };

// Cache em memória compartilhada entre componentes.
const memCache: Record<HlEnv, UniverseState> = {
  mainnet: { assets: new Set(), sugestoes: [], loading: false },
  testnet: { assets: new Set(), sugestoes: [], loading: false },
};
let inFlight: Partial<Record<HlEnv, Promise<UniverseState>>> = {};
const listeners = new Set<() => void>();
function notify() { for (const l of listeners) l(); }

// Nome HL puro (SOL) ↔ símbolo do app (SOLUSDT).
export function toHl(symbol: string): string {
  const s = symbol.toUpperCase();
  if (s.endsWith("USDT")) return s.slice(0, -4);
  if (s.endsWith("USD")) return s.slice(0, -3);
  return s;
}
export function fromHl(name: string): string {
  return `${name.toUpperCase()}USDT`;
}

function readCache(env: HlEnv): CachedUniverse | null {
  try {
    const raw = localStorage.getItem(LS_KEY(env));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedUniverse;
    if (!parsed?.assets || !Array.isArray(parsed.assets)) return null;
    if (Date.now() - Number(parsed.ts ?? 0) > TTL_MS) return null;
    return parsed;
  } catch { return null; }
}
function writeCache(env: HlEnv, assets: string[]) {
  try { localStorage.setItem(LS_KEY(env), JSON.stringify({ ts: Date.now(), assets })); } catch {}
}

async function fetchUniverse(env: HlEnv, force = false): Promise<UniverseState> {
  if (!force) {
    const cached = readCache(env);
    if (cached) {
      memCache[env] = { assets: new Set(cached.assets), sugestoes: memCache[env].sugestoes, loading: false };
      return memCache[env];
    }
  }
  if (inFlight[env]) return inFlight[env]!;
  memCache[env] = { ...memCache[env], loading: true };
  notify();
  const p = (async () => {
    try {
      const r: any = await callEdge("hl-universe-check", { env, symbols: [] });
      const assets: string[] = Array.isArray(r?.universe) ? r.universe : [];
      const sugestoes: string[] = Array.isArray(r?.sugestoes) ? r.sugestoes : [];
      writeCache(env, assets);
      memCache[env] = { assets: new Set(assets), sugestoes, loading: false };
    } catch {
      // Falha silenciosa: sem universe, tudo passa (fail-open) — o engine ainda
      // pausa moeda ausente com aviso claro (retCode -2). Preventivo, não bloqueante.
      memCache[env] = { assets: new Set(), sugestoes: [], loading: false };
    }
    notify();
    return memCache[env];
  })();
  inFlight[env] = p;
  try { return await p; } finally { delete inFlight[env]; }
}

// Env alvo para checagem de compatibilidade.
// - Credencial vinculada → env da credencial.
// - Sem credencial (dry_run) → mainnet, é a referência de "vai virar real".
export function envAlvoForContext(opts: { credentialEnv?: string | null; execucaoModo?: string | null }): HlEnv {
  const e = opts.credentialEnv?.toLowerCase();
  if (e === "mainnet" || e === "testnet") return e;
  return "mainnet";
}

export function isInUniverse(symbol: string, env: HlEnv): boolean {
  const set = memCache[env].assets;
  if (set.size === 0) return true; // fail-open: sem universe, não bloqueia
  return set.has(toHl(symbol));
}

// Hook React: expõe estado do universe pro env pedido (ou ambos).
export function useHlUniverse(env: HlEnv | "both" = "both") {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (env === "both" || env === "mainnet") fetchUniverse("mainnet");
    if (env === "both" || env === "testnet") fetchUniverse("testnet");
    return () => { listeners.delete(l); };
  }, [env]);

  return {
    mainnet: memCache.mainnet.assets,
    testnet: memCache.testnet.assets,
    loading: memCache.mainnet.loading || memCache.testnet.loading,
    isInUniverse: (symbol: string, e: HlEnv) => isInUniverse(symbol, e),
    sugestoes: (e: HlEnv) => memCache[e].sugestoes,
  };
}
