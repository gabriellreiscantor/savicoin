// Comparativo entre portfólios — ranking por retorno % no período escolhido.
// Read-only. Fonte: portfolios (capital/taxas/pausadas) + ordens_log (lucro/tp/sl/drawdown no período).
// Retorno % = lucro_período / capital × 100 — métrica única de comparação entre portfólios de banca diferente.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor, MODOS_META } from "@/lib/modos";
import { ExecBadge } from "@/components/ExecBadge";
import { Trophy } from "lucide-react";

export const Route = createFileRoute("/_authenticated/comparativo")({
  ssr: false,
  component: ComparativoPage,
});

type Periodo = "7d" | "30d" | "all";

type Row = {
  id: string;
  nome: string;
  execucao_modo: string | null;
  modo: string | null;
  capital: number;
  taxas: number;
  lucro: number;
  retorno_pct: number;
  tps: number;
  stops: number;
  win_rate: number | null; // 0..1
  drawdown: number; // USD positivo = magnitude
  pausadas: number;
};

function ComparativoPage() {
  const [periodo, setPeriodo] = useState<Periodo>("30d");
  const [rows, setRows] = useState<Row[] | null>(null);

  async function load() {
    const since = new Date();
    if (periodo === "7d") since.setDate(since.getDate() - 7);
    else if (periodo === "30d") since.setDate(since.getDate() - 30);
    else since.setFullYear(since.getFullYear() - 10);

    const [{ data: portfolios }, { data: ordens }, { data: pausadas }] = await Promise.all([
      supabase.from("portfolios").select("id, nome, modo, execucao_modo, capital_usd, taxas_acumuladas_usd").eq("ativo", true).eq("is_lab", false).is("archived_at", null).order("created_at"),
      supabase.from("ordens_log").select("portfolio_id, tipo, pnl_usd, created_at")
        .gte("created_at", since.toISOString()).order("created_at", { ascending: true }).limit(20000),
      supabase.from("moedas_estado").select("portfolio_id, pausada").eq("pausada", true),
    ]);

    const byPort: Record<string, { tps: number; stops: number; lucro: number; drawdown: number; peak: number; cum: number }> = {};
    for (const o of (ordens ?? []) as any[]) {
      const b = (byPort[o.portfolio_id] ??= { tps: 0, stops: 0, lucro: 0, drawdown: 0, peak: 0, cum: 0 });
      if (o.tipo === "TP") b.tps += 1;
      if (o.tipo === "SL") b.stops += 1;
      const pnl = Number(o.pnl_usd);
      if (Number.isFinite(pnl)) {
        b.lucro += pnl;
        b.cum += pnl;
        if (b.cum > b.peak) b.peak = b.cum;
        const dd = b.peak - b.cum;
        if (dd > b.drawdown) b.drawdown = dd;
      }
    }
    const pausadasCount: Record<string, number> = {};
    for (const p of (pausadas ?? []) as any[]) pausadasCount[p.portfolio_id] = (pausadasCount[p.portfolio_id] ?? 0) + 1;

    const out: Row[] = ((portfolios ?? []) as any[]).map((p) => {
      const b = byPort[p.id] ?? { tps: 0, stops: 0, lucro: 0, drawdown: 0, peak: 0, cum: 0 };
      const capital = Number(p.capital_usd) || 0;
      const total = b.tps + b.stops;
      return {
        id: p.id,
        nome: p.nome,
        execucao_modo: p.execucao_modo,
        modo: p.modo,
        capital,
        taxas: Number(p.taxas_acumuladas_usd ?? 0),
        lucro: b.lucro,
        retorno_pct: capital > 0 ? (b.lucro / capital) * 100 : 0,
        tps: b.tps,
        stops: b.stops,
        win_rate: total > 0 ? b.tps / total : null,
        drawdown: b.drawdown,
        pausadas: pausadasCount[p.id] ?? 0,
      };
    });
    out.sort((a, b) => b.retorno_pct - a.retorno_pct);
    setRows(out);
  }

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [periodo]);

  const winner = rows && rows.length > 0 ? rows[0] : null;

  return (
    <div className="space-y-4 pb-16">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg flex items-center gap-2">
            <Trophy size={18} className="text-[color:var(--accent-gold)]" /> Comparativo
          </h1>
          <p className="text-[11px]" style={{ color: "#8A8F9E" }}>Ranking por retorno % — a única métrica justa entre portfólios de capitais diferentes.</p>
        </div>
        <PeriodoTabs value={periodo} onChange={setPeriodo} />
      </header>

      {rows === null ? (
        <div className="h-40 rounded-[14px] shimmer" />
      ) : rows.length === 0 ? (
        <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-6 text-center text-[13px] text-[color:var(--fg-secondary)]">
          Nenhum portfólio ativo.
        </div>
      ) : (
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-[color:var(--hairline)] text-[10px] caps text-[color:var(--fg-secondary)]">
                  <Th className="text-left pl-4">#</Th>
                  <Th className="text-left">portfólio</Th>
                  <Th>capital</Th>
                  <Th>lucro</Th>
                  <Th className="text-[color:var(--accent-gold)]">retorno %</Th>
                  <Th>taxas</Th>
                  <Th>tps</Th>
                  <Th>stops</Th>
                  <Th>win rate</Th>
                  <Th>drawdown</Th>
                  <Th className="pr-4">pausadas</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const isWinner = i === 0 && (r.tps + r.stops) > 0;
                  const modo = MODOS_META.find((m) => m.key === r.modo);
                  return (
                    <tr
                      key={r.id}
                      className={`border-b border-[color:var(--hairline)] last:border-b-0 transition hover:bg-[color:var(--surface-muted)]/40 ${
                        isWinner ? "bg-[color:var(--accent-gold-soft)]" : ""
                      }`}
                    >
                      <td className="pl-4 py-2.5 mono text-[11px] text-[color:var(--fg-muted)]">
                        {isWinner ? <Trophy size={13} className="text-[color:var(--accent-gold)]" /> : i + 1}
                      </td>
                      <td className="py-2.5">
                        <Link to="/portfolio/$id" params={{ id: r.id }} className="hover:text-[color:var(--accent-gold)]">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate max-w-[140px]">{r.nome}</span>
                            <ExecBadge modo={r.execucao_modo} />
                          </div>
                          {modo && <div className="mt-0.5 text-[9px] caps text-[color:var(--fg-muted)]">{modo.label}</div>}
                        </Link>
                      </td>
                      <td className="py-2.5 mono text-right text-[color:var(--fg-secondary)]">${r.capital.toLocaleString("en-US")}</td>
                      <td className={`py-2.5 mono text-right ${pnlColor(r.lucro)}`}>{formatUsd(r.lucro)}</td>
                      <td className={`py-2.5 mono text-right font-medium ${pnlColor(r.lucro)}`}>
                        {r.retorno_pct > 0 ? "+" : r.retorno_pct < 0 ? "−" : ""}
                        {Math.abs(r.retorno_pct).toFixed(2)}%
                      </td>
                      <td className="py-2.5 mono text-right text-[color:var(--fg-muted)]">−${r.taxas.toFixed(2)}</td>
                      <td className="py-2.5 mono text-right text-[color:var(--profit)]">{r.tps}</td>
                      <td className="py-2.5 mono text-right text-[color:var(--loss)]">{r.stops}</td>
                      <td className="py-2.5 mono text-right text-[color:var(--fg-secondary)]">
                        {r.win_rate == null ? "—" : `${Math.round(r.win_rate * 100)}%`}
                      </td>
                      <td className="py-2.5 mono text-right text-[color:var(--loss)]">
                        {r.drawdown > 0 ? `−$${r.drawdown.toFixed(2)}` : "—"}
                      </td>
                      <td className="pr-4 py-2.5 mono text-right text-[color:var(--fg-secondary)]">
                        {r.pausadas > 0 ? <span className="text-[color:var(--accent-gold)]">{r.pausadas}</span> : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <footer className="sticky bottom-16 rounded-[10px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold-soft)] p-3 text-[11px] text-[color:var(--accent-gold)] text-center">
        Retorno % é a métrica de comparação — capitais diferem entre portfólios.
      </footer>

      {winner && (winner.tps + winner.stops) > 0 && (
        <p className="text-[10px] text-[color:var(--fg-muted)] text-center">
          Taxas exibidas são acumuladas desde a criação (não filtradas pelo período).
        </p>
      )}
    </div>
  );
}

function PeriodoTabs({ value, onChange }: { value: Periodo; onChange: (v: Periodo) => void }) {
  const opts: { k: Periodo; label: string }[] = [
    { k: "7d", label: "7d" },
    { k: "30d", label: "30d" },
    { k: "all", label: "tudo" },
  ];
  return (
    <div className="inline-flex rounded-[10px] border border-[color:var(--border)] p-0.5 bg-[color:var(--background)]">
      {opts.map((o) => (
        <button
          key={o.k}
          onClick={() => onChange(o.k)}
          className={`px-3 py-1 caps text-[10px] rounded-[8px] transition ${
            value === o.k
              ? "bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)]"
              : "text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Th({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <th className={`py-2 px-1.5 font-normal text-right ${className}`}>{children}</th>;
}
