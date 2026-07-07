import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor, MODOS_META } from "@/lib/modos";
import { ChevronRight, Plus } from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard")({
  ssr: false,
  component: DashboardPage,
});

type Portfolio = {
  id: string; nome: string; modo: string; capital_usd: number;
  dry_run: boolean; ativo: boolean; parado: boolean; pausado_ate: string | null;
  lucro_acumulado: number; perda_dia: number;
};

function DashboardPage() {
  const [items, setItems] = useState<Portfolio[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    async function load() {
      const { data } = await supabase.from("portfolios").select("*").order("created_at", { ascending: false });
      if (alive) { setItems((data ?? []) as Portfolio[]); setLoading(false); }
    }
    load();
    const ch = supabase.channel("dash-portfolios")
      .on("postgres_changes", { event: "*", schema: "public", table: "portfolios" }, load)
      .subscribe();
    return () => { alive = false; supabase.removeChannel(ch); };
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-bold">Portfólios</h1>
          <p className="text-xs text-muted-foreground">Motor roda a cada 1 minuto.</p>
        </div>
      </div>

      {loading && <div className="text-sm text-muted-foreground">Carregando...</div>}

      {!loading && items.length === 0 && (
        <div className="rounded-xl border border-dashed border-border bg-card/50 p-8 text-center">
          <p className="text-sm text-muted-foreground">Nenhum portfólio ainda.</p>
          <Link to="/new" className="mt-4 inline-flex items-center gap-1 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            <Plus size={16} /> Criar portfólio
          </Link>
        </div>
      )}

      <div className="grid gap-3">
        {items.map((p) => {
          const modo = MODOS_META.find((m) => m.key === p.modo);
          const status = p.parado ? "STOPPED" : (p.pausado_ate && new Date(p.pausado_ate) > new Date()) ? "PAUSED" : p.ativo ? "RUNNING" : "OFF";
          const statusColor = status === "RUNNING" ? "bg-primary/15 text-primary" : status === "STOPPED" ? "bg-[color:var(--loss)]/15 text-[color:var(--loss)]" : "bg-[color:var(--warn)]/15 text-[color:var(--warn)]";
          return (
            <Link
              key={p.id}
              to="/portfolio/$id"
              params={{ id: p.id }}
              className="rounded-xl border border-border bg-card p-4 hover:border-primary/40 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate font-semibold">{p.nome}</h3>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${p.dry_run ? "bg-[color:var(--warn)]/20 text-[color:var(--warn)]" : "bg-[color:var(--loss)]/20 text-[color:var(--loss)]"}`}>
                      {p.dry_run ? "DRY RUN" : "LIVE"}
                    </span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${statusColor}`}>{status}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className={modo?.color}>{modo?.label ?? p.modo}</span>
                    <span>Capital ${Number(p.capital_usd).toLocaleString("en-US")}</span>
                    {Number(p.perda_dia) > 0 && (
                      <span className="text-[color:var(--loss)]">Perda dia -${Number(p.perda_dia).toFixed(2)}</span>
                    )}
                  </div>
                </div>
                <ChevronRight className="mt-1 text-muted-foreground" size={18} />
              </div>
              <div className="mt-3">
                <div className={`tabular font-mono text-2xl font-bold ${pnlColor(p.lucro_acumulado)}`}>
                  {formatUsd(p.lucro_acumulado)}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Lucro acumulado</div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
