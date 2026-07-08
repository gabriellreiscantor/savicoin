// Badge único de modo de execução. Fonte da verdade: portfolios.execucao_modo.
// Usado em: header do portfólio, card do dashboard, e qualquer lista/tela que
// exiba modo de execução. Nunca ler `dry_run` para UI — está deprecado.
import { InfoTip } from "@/lib/glossary";

export type ExecMode = "dry_run" | "testnet" | "mainnet" | string | null | undefined;

export function ExecBadge({ modo }: { modo: ExecMode }) {
  const m = modo ?? "dry_run";
  const cls =
    m === "mainnet" ? "border-[color:var(--loss)]/50 text-[color:var(--loss)]"
      : m === "testnet" ? "border-emerald-400/40 text-emerald-400"
        : "border-[color:var(--accent-gold)]/40 text-[color:var(--accent-gold)]";
  const label = m === "mainnet" ? "mainnet · ao vivo" : m === "testnet" ? "testnet · fake" : "simulação local";
  const tip = m === "mainnet"
    ? "Modo ao vivo: ordens reais enviadas à Bybit com seu capital."
    : m === "testnet"
      ? "Testnet Bybit: ordens reais na exchange, mas dinheiro fake."
      : "Simulação local: preços reais, decisões reais, ZERO ordens enviadas.";
  return (
    <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 caps text-[9px] ${cls}`}>
      {label}
      <InfoTip text={tip} />
    </span>
  );
}
