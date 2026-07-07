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

  const filtered = filtro === "all" ? ordens : ordens.filter((o) => o.tipo === filtro);

  return (
    <div className="space-y-4">
      <button onClick={() => navigate({ to: "/portfolio/$id", params: { id } })} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft size={16} /> Portfólio
      </button>

      <div className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Ordens</h2>
        <div className="mt-2 flex flex-wrap gap-1">
          {["all", "base", "safety", "tp", "stop", "close_manual"].map((t) => (
            <button key={t} onClick={() => setFiltro(t)}
              className={`rounded-md border px-2 py-0.5 text-[11px] ${filtro === t ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
              {t}
            </button>
          ))}
        </div>
        <div className="mt-3 divide-y divide-border">
          {filtered.map((o) => (
            <div key={o.id} className="flex items-center justify-between py-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold">{o.symbol}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    o.tipo === "tp" ? "bg-primary/20 text-primary"
                    : o.tipo === "stop" ? "bg-[color:var(--loss)]/20 text-[color:var(--loss)]"
                    : "bg-muted text-muted-foreground"
                  }`}>{o.tipo.toUpperCase()}</span>
                  {o.lado && <span className="text-muted-foreground">{o.lado}</span>}
                </div>
                <div className="text-[10px] text-muted-foreground">{new Date(o.created_at).toLocaleString()}</div>
              </div>
              <div className="text-right tabular font-mono">
                <div>{o.preco ? Number(o.preco).toFixed(4) : "—"}</div>
                {o.pnl_usd != null && <div className={pnlColor(o.pnl_usd)}>{formatUsd(o.pnl_usd)}</div>}
              </div>
            </div>
          ))}
          {filtered.length === 0 && <div className="py-4 text-center text-xs text-muted-foreground">Nenhuma ordem.</div>}
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Eventos</h2>
        <div className="mt-2 divide-y divide-border">
          {eventos.map((e) => (
            <div key={e.id} className="py-2 text-xs">
              <div className="flex items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  e.nivel === "error" ? "bg-[color:var(--loss)]/20 text-[color:var(--loss)]"
                  : e.nivel === "warn" ? "bg-[color:var(--warn)]/20 text-[color:var(--warn)]"
                  : "bg-muted text-muted-foreground"
                }`}>{e.nivel.toUpperCase()}</span>
                <span className="text-[10px] text-muted-foreground">{new Date(e.created_at).toLocaleString()}</span>
              </div>
              <div className="mt-0.5">{e.mensagem}</div>
            </div>
          ))}
          {eventos.length === 0 && <div className="py-4 text-center text-xs text-muted-foreground">Sem eventos.</div>}
        </div>
      </div>
    </div>
  );
}
