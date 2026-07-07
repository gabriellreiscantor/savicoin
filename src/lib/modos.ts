// Modos metadata e helpers de UI. Cores em dourado/info/loss — verde é reservado a P&L real.
export const MODOS_META: { key: string; label: string; desc: string; color: string; risk: 1 | 2 | 3 | 4 }[] = [
  { key: "conservador", label: "Conservador", desc: "Menor risco · TP 0.6% · base 0.8%",     color: "text-[color:var(--info)]", risk: 1 },
  { key: "moderado",    label: "Moderado",    desc: "Balanceado · TP 0.9% · base 1.2%",       color: "text-[color:var(--accent-gold)]", risk: 2 },
  { key: "bull",        label: "Bull",        desc: "Só long · TP 1.3%",                      color: "text-[color:var(--accent-gold)]", risk: 2 },
  { key: "bear",        label: "Bear",        desc: "Apenas short · TP 1.0%",                 color: "text-[color:var(--info)]", risk: 3 },
  { key: "agressivo",   label: "Agressivo",   desc: "Long/short · TP 1.2% · base 1.8%",       color: "text-[color:var(--loss)]", risk: 4 },
];

export function formatUsd(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return `${sign}$${s}`;
}

export function pnlColor(v: number | null | undefined): string {
  if (v == null) return "text-[color:var(--fg-secondary)]";
  const n = Number(v);
  if (n > 0) return "text-[color:var(--profit)]";
  if (n < 0) return "text-[color:var(--loss)]";
  return "text-[color:var(--fg-secondary)]";
}

export function riskColor(risk: number): string {
  if (risk <= 1) return "var(--info)";
  if (risk <= 3) return "var(--accent-gold)";
  return "var(--loss)";
}
