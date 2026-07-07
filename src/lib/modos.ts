// Coin sets, modos metadata e helpers de UI.
export const COIN_SETS: Record<string, string[]> = {
  majors: ["BTCUSDT", "ETHUSDT"],
  top5:   ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"],
};

export const MODOS_META: { key: string; label: string; desc: string; color: string }[] = [
  { key: "conservador", label: "Conservador", desc: "Menor risco, TP 0.6%, base 0.8%.", color: "text-emerald-300" },
  { key: "moderado",    label: "Moderado",    desc: "Balanceado, TP 0.9%, base 1.2%.",  color: "text-sky-300" },
  { key: "agressivo",   label: "Agressivo",   desc: "Long/short, TP 1.2%, base 1.8%.",  color: "text-amber-300" },
  { key: "bull",        label: "Bull",        desc: "Só long, TP 1.3%.",                color: "text-primary" },
  { key: "bear",        label: "Bear",        desc: "Apenas short, TP 1.0%.",           color: "text-rose-300" },
];

export function formatUsd(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const s = n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (n > 0 ? "+" : "") + "$" + s;
}

export function pnlColor(v: number | null | undefined): string {
  if (v == null) return "text-muted-foreground";
  const n = Number(v);
  if (n > 0) return "text-[color:var(--profit)]";
  if (n < 0) return "text-[color:var(--loss)]";
  return "text-muted-foreground";
}
