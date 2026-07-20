// Badge compacto pra sinalizar se um par está listado na Hyperliquid do env alvo.
// Verde (✓) = listado, âmbar (✗) = ausente. Fail-open: só marca ✗ quando
// o universe já foi carregado (caso contrário some, sem cravar dúvida).

import type { HlEnv } from "@/lib/hlUniverse";

export function HlBadge({ ok, env, hideWhenOk = false }: { ok: boolean; env: HlEnv; hideWhenOk?: boolean }) {
  if (ok && hideWhenOk) return null;
  const cls = ok
    ? "border-emerald-400/40 text-emerald-400 bg-emerald-400/5"
    : "border-[color:var(--loss)]/50 text-[color:var(--loss)] bg-[color:var(--loss)]/5";
  return (
    <span className={`ml-1 rounded-sm border px-1 py-[1px] mono text-[9px] leading-none ${cls}`}
      title={ok ? `Listado na Hyperliquid ${env}` : `Indisponível na Hyperliquid ${env}`}>
      HL {env === "mainnet" ? "main" : "test"} {ok ? "✓" : "✗"}
    </span>
  );
}
