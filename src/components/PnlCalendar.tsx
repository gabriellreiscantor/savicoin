// Heatmap de PnL fechado por dia. Fonte: ordens_log com pnl_usd != null.
// - <PnlCalendarMini days={14}/>  para dashboard
// - <PnlCalendarMonth ordens={...}/> para página do portfólio, com navegação mês±1.
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatUsd } from "@/lib/modos";

export type OrdemLike = { created_at: string; pnl_usd: number | null };

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function aggregate(ordens: OrdemLike[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of ordens) {
    if (o.pnl_usd == null) continue;
    // Bucket por dia LOCAL (Cuiabá, UTC-4). Se slicássemos a string ISO, ordens noturnas cairiam no dia seguinte em UTC.
    const k = dayKey(new Date(o.created_at));
    out[k] = (out[k] ?? 0) + Number(o.pnl_usd);
  }
  return out;
}

function toneFor(pnl: number, maxAbs: number): string {
  if (pnl === 0 || maxAbs === 0) return "bg-[color:var(--surface-muted)]";
  const intensity = Math.min(1, Math.abs(pnl) / maxAbs);
  const alpha = 0.15 + intensity * 0.75;
  return pnl > 0
    ? `bg-[color:var(--profit)]`
    : `bg-[color:var(--loss)]`;
}
function styleFor(pnl: number, maxAbs: number): React.CSSProperties {
  if (pnl === 0 || maxAbs === 0) return {};
  const intensity = Math.min(1, Math.abs(pnl) / maxAbs);
  return { opacity: 0.2 + intensity * 0.8 };
}

// Mini: últimos N dias em linha. Ideal para dashboard.
export function PnlCalendarMini({ ordens, days = 14 }: { ordens: OrdemLike[]; days?: number }) {
  const map = useMemo(() => aggregate(ordens), [ordens]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cells = Array.from({ length: days }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (days - 1 - i));
    return { d, pnl: map[dayKey(d)] ?? 0 };
  });
  const maxAbs = Math.max(0.01, ...cells.map((c) => Math.abs(c.pnl)));
  const total = cells.reduce((a, c) => a + c.pnl, 0);
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="caps text-[10px] text-[color:var(--fg-secondary)]">últimos {days} dias</span>
        <span className={`mono text-[11px] ${total > 0 ? "text-[color:var(--profit)]" : total < 0 ? "text-[color:var(--loss)]" : "text-[color:var(--fg-muted)]"}`}>{formatUsd(total)}</span>
      </div>
      <div className="mt-1.5 flex gap-[3px]">
        {cells.map((c, i) => (
          <div
            key={i}
            title={`${dayKey(c.d)} · ${formatUsd(c.pnl)}`}
            className={`h-6 flex-1 rounded-[3px] ${toneFor(c.pnl, maxAbs)}`}
            style={styleFor(c.pnl, maxAbs)}
          />
        ))}
      </div>
    </div>
  );
}

// Mês inteiro em grade 7×N. Suporta filtro anterior/próximo.
export function PnlCalendarMonth({ ordens }: { ordens: OrdemLike[] }) {
  const map = useMemo(() => aggregate(ordens), [ordens]);
  const now = new Date();
  const [ref, setRef] = useState(new Date(now.getFullYear(), now.getMonth(), 1));

  const year = ref.getFullYear();
  const month = ref.getMonth();
  const firstDow = new Date(year, month, 1).getDay(); // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: ({ d: Date; pnl: number } | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    cells.push({ d, pnl: map[dayKey(d)] ?? 0 });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const monthCells = cells.filter(Boolean) as { d: Date; pnl: number }[];
  const maxAbs = Math.max(0.01, ...monthCells.map((c) => Math.abs(c.pnl)));
  const total = monthCells.reduce((a, c) => a + c.pnl, 0);
  const label = ref.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

  return (
    <div>
      <div className="flex items-center justify-between">
        <button
          onClick={() => setRef(new Date(year, month - 1, 1))}
          className="rounded-[6px] border border-[color:var(--border)] p-1 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
        >
          <ChevronLeft size={12} />
        </button>
        <span className="caps text-[11px]">{label}</span>
        <button
          onClick={() => setRef(new Date(year, month + 1, 1))}
          className="rounded-[6px] border border-[color:var(--border)] p-1 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
        >
          <ChevronRight size={12} />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-[3px] text-center text-[9px] text-[color:var(--fg-muted)]">
        {["D", "S", "T", "Q", "Q", "S", "S"].map((w, i) => <div key={i}>{w}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-[3px]">
        {cells.map((c, i) => c === null ? (
          <div key={i} className="aspect-square rounded-[4px]" />
        ) : (
          <div
            key={i}
            title={`${dayKey(c.d)} · ${formatUsd(c.pnl)}`}
            className={`aspect-square rounded-[4px] flex flex-col justify-between p-[3px] ${toneFor(c.pnl, maxAbs)}`}
            style={styleFor(c.pnl, maxAbs)}
          >
            <span className="mono text-[8px] text-[color:var(--foreground)]/70 self-end leading-none">{c.d.getDate()}</span>
            {c.pnl !== 0 && (
              <span className={`mono text-[9px] leading-none font-medium truncate w-full ${c.pnl > 0 ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}`}>
                {c.pnl > 0 ? "+" : "−"}${Math.abs(c.pnl) >= 100 ? Math.round(Math.abs(c.pnl)) : Math.abs(c.pnl).toFixed(Math.abs(c.pnl) >= 10 ? 1 : 2)}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between text-[10px]">
        <span className="text-[color:var(--fg-muted)]">total do mês</span>
        <span className={`mono ${total > 0 ? "text-[color:var(--profit)]" : total < 0 ? "text-[color:var(--loss)]" : "text-[color:var(--fg-muted)]"}`}>{formatUsd(total)}</span>
      </div>
    </div>
  );
}
