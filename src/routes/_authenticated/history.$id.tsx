import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor } from "@/lib/modos";
import { ChevronLeft } from "lucide-react";

export const Route = createFileRoute("/_authenticated/history/$id")({
  ssr: false,
  component: HistoryPage,
});

function HistoryPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [ordens, setOrdens] = useState<any[]>([]);
  const [eventos, setEventos] = useState<any[]>([]);
  const [filtro, setFiltro] = useState<string>("all");
  const [modoFiltro, setModoFiltro] = useState<"all" | "real" | "fake">("all");

  useEffect(() => {
    async function load() {
      const [{ data: od }, { data: ed }] = await Promise.all([
        supabase.from("ordens_log").select("*").eq("portfolio_id", id).order("created_at", { ascending: false }).limit(300),
        supabase.from("eventos_log").select("*").eq("portfolio_id", id).order("created_at", { ascending: false }).limit(100),
      ]);
      setOrdens(od ?? []); setEventos(ed ?? []);
    }
    load();
    const ch = supabase.channel(`hist-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "ordens_log", filter: `portfolio_id=eq.${id}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "eventos_log", filter: `portfolio_id=eq.${id}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [id]);

  // ordens_log.dry_run é gravado no momento da inserção (reflete modo histórico:
  // testnet e mainnet gravam dry_run=false; simulado grava dry_run=true).
  const byTipo = filtro === "all" ? ordens : ordens.filter((o) => o.tipo === filtro);
  const filtered = modoFiltro === "all"
    ? byTipo
    : byTipo.filter((o) => modoFiltro === "real" ? o.dry_run === false : o.dry_run === true);

  return (
    <div className="space-y-5">
      <button onClick={() => navigate({ to: "/portfolio/$id", params: { id } })} className="flex items-center gap-1 text-xs text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]">
        <ChevronLeft size={14} /> portfólio
      </button>

      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="caps text-[12px]">ordens</h2>
          <span className="mono text-[10px] text-[color:var(--fg-muted)]">{filtered.length}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {["all", "base", "safety", "tp", "stop", "close_manual"].map((t) => (
            <button key={t} onClick={() => setFiltro(t)}
              className={`rounded-[6px] border px-2 py-0.5 caps text-[9px] transition ${
                filtro === t ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"
              }`}>
              {t}
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="caps text-[9px] text-[color:var(--fg-muted)] mr-1">modo:</span>
          {([
            ["all", "todos"],
            ["real", "real"],
            ["fake", "simulado/testnet"],
          ] as const).map(([k, lbl]) => (
            <button key={k} onClick={() => setModoFiltro(k)}
              className={`rounded-[6px] border px-2 py-0.5 caps text-[9px] transition ${
                modoFiltro === k
                  ? (k === "real" ? "border-[color:var(--loss)]/60 text-[color:var(--loss)]" : k === "fake" ? "border-emerald-400/50 text-emerald-400" : "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]")
                  : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"
              }`}>
              {lbl}
            </button>
          ))}
        </div>
        <div className="mt-4 divide-y divide-[color:var(--hairline)]">
          {filtered.map((o) => (
            <div key={o.id} className="flex items-center justify-between py-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="mono">{o.symbol}</span>
                  <span className={`caps rounded-sm border px-1.5 py-0.5 text-[9px] ${
                    o.tipo === "tp" ? "border-[color:var(--profit)]/40 text-[color:var(--profit)]"
                    : o.tipo === "stop" ? "border-[color:var(--loss)]/40 text-[color:var(--loss)]"
                    : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"
                  }`}>{o.tipo}</span>
                  {o.lado && <span className="mono text-[10px] text-[color:var(--fg-muted)]">{o.lado}</span>}
                </div>
                <div className="mono mt-0.5 text-[10px] text-[color:var(--fg-muted)]">{new Date(o.created_at).toLocaleString()}</div>
              </div>
              <div className="text-right">
                <div className="mono text-[color:var(--foreground)]">{o.preco ? Number(o.preco).toFixed(4) : "—"}</div>
                {o.pnl_usd != null && <div className={`mono text-[11px] ${pnlColor(o.pnl_usd)}`}>{formatUsd(o.pnl_usd)}</div>}
              </div>
            </div>
          ))}
          {filtered.length === 0 && <div className="py-6 text-center text-xs text-[color:var(--fg-muted)]">nenhuma ordem</div>}
        </div>
      </section>

      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <h2 className="caps text-[12px]">eventos</h2>
        <div className="mt-3 divide-y divide-[color:var(--hairline)]">
          {eventos.map((e) => (
            <div key={e.id} className="py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <span className={`caps rounded-sm border px-1.5 py-0.5 text-[9px] ${
                  e.nivel === "error" ? "border-[color:var(--loss)]/40 text-[color:var(--loss)]"
                  : e.nivel === "warn" ? "border-[color:var(--accent-gold)]/40 text-[color:var(--accent-gold)]"
                  : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"
                }`}>{e.nivel}</span>
                <span className="mono text-[10px] text-[color:var(--fg-muted)]">{new Date(e.created_at).toLocaleString()}</span>
              </div>
              <div className="mt-1 text-[color:var(--foreground)]/90">{e.mensagem}</div>
            </div>
          ))}
          {eventos.length === 0 && <div className="py-6 text-center text-xs text-[color:var(--fg-muted)]">sem eventos</div>}
        </div>
      </section>
    </div>
  );
}
