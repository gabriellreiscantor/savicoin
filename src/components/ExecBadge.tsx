// Badge único de modo de execução + FakeChip para valores monetários não-reais.
// Fonte da verdade: portfolios.execucao_modo. Nunca ler `dry_run` para UI.
import { InfoTip } from "@/lib/glossary";

export type ExecMode = "dry_run" | "testnet" | "mainnet" | string | null | undefined;

export function isReal(modo: ExecMode): boolean {
  return modo === "mainnet";
}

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

// Chip discreto de 10px indicando valor monetário oriundo de portfólio não-mainnet.
// Usar SEMPRE que exibir $ derivado de portfólio simulado/testnet fora do card principal.
export function FakeChip({ modo, className = "" }: { modo: ExecMode; className?: string }) {
  if (isReal(modo)) return null;
  const isTestnet = modo === "testnet";
  return (
    <span
      className={`ml-1 inline-flex items-center rounded-sm border px-1 py-[1px] caps text-[9px] leading-none opacity-80 ${
        isTestnet
          ? "border-emerald-400/40 text-emerald-400"
          : "border-[color:var(--accent-gold)]/40 text-[color:var(--accent-gold)]"
      } ${className}`}
      title={isTestnet ? "Valor de testnet — dinheiro fake" : "Valor simulado — nenhum dinheiro real envolvido"}
    >
      fake
    </span>
  );
}
