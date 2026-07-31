// ABA LAB — sandbox de simulação, 100% isolada da operação séria.
//
// Isolamento (três camadas, todas fail-closed):
//  1. Banco: trigger força execucao_modo='dry_run' em qualquer portfólio is_lab.
//  2. Executor: `loadCreds` retorna null para is_lab — nenhuma ordem real sai.
//  3. App: toda query séria filtra `is_lab=false`; esta página filtra `is_lab=true`.

import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { LabBadge } from "@/components/LabBadge";
import { ResetAllButton } from "@/components/ResetAllButton";
import { unrealizedByPortfolio, closedStats, type EstadoLike, type SnapLike, type CfgLike, type OrdemLike } from "@/lib/lab";
import { FlaskConical, Plus, RefreshCw, TrendingDown, TrendingUp, ChevronRight } from "lucide-react";

export const Route = createFileRoute("/_authenticated/lab")({
  component: LabPage,
  head: () => ({
    meta: [
      { title: "LAB · Sandbox de simulação — SAVI" },
      { name: "description", content: "Laboratório de portfólios simulados: teste estratégias agressivas sem risco, isolado da operação séria." },
      { property: "og:title", content: "LAB · Sandbox de simulação — SAVI" },
      { property: "og:description", content: "Laboratório de portfólios simulados: teste estratégias agressivas sem risco, isolado da operação séria." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;

function LabPage() {
  const [loading, setLoading] = useState(true);
  const [criando, setCriando] = useState(false);
  const [ports, setPorts] = useState<any[]>([]);
  const [ordens, setOrdens] = useState<OrdemLike[]>([]);
  const [estados, setEstados] = useState<EstadoLike[]>([]);
  const [snaps, setSnaps] = useState<SnapLike[]>([]);
  const [cfgs, setCfgs] = useState<CfgLike[]>([]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const { data: pd } = await supabase
      .from("portfolios").select("*")
      .eq("is_lab", true).eq("ativo", true).is("archived_at", null)
      .order("created_at", { ascending: false });
    const pids = (pd ?? []).map((p: any) => p.id);
    setPorts(pd ?? []);

    if (pids.length === 0) {
      setOrdens([]); setEstados([]); setSnaps([]); setCfgs([]); setLoading(false); return;
    }
    const [o, e, s, c] = await Promise.all([
      supabase.from("ordens_log").select("portfolio_id, pnl_usd, created_at, tipo").in("portfolio_id", pids).order("created_at", { ascending: false }).limit(1000),
      supabase.from("moedas_estado").select("portfolio_id, symbol, ciclo_ativo, lado, preco_medio, qtd_total").in("portfolio_id", pids),
      supabase.from("tick_snapshot").select("portfolio_id, symbol, price").in("portfolio_id", pids),
      supabase.from("moedas_config").select("portfolio_id, symbol, alavancagem, estrategia").in("portfolio_id", pids),
    ]);
    setOrdens((o.data ?? []) as OrdemLike[]);
    setEstados((e.data ?? []) as EstadoLike[]);
    setSnaps((s.data ?? []) as SnapLike[]);
    setCfgs((c.data ?? []) as CfgLike[]);
    setLoading(false);
  }, []);

  useEffect(() => { load(); const t = setInterval(() => load(true), 30_000); return () => clearInterval(t); }, [load]);

  const unreal = useMemo(() => unrealizedByPortfolio(estados, snaps, cfgs), [estados, snaps, cfgs]);
  const stats = useMemo(() => closedStats(ordens), [ordens]);

  const totalCapital = ports.reduce((a, p) => a + Number(p.capital_usd ?? 0), 0);
  const totalRealizado = ports.reduce((a, p) => a + Number(p.lucro_acumulado ?? 0), 0);
  const totalFlutuante = Object.values(unreal).reduce((a, u) => a + u.pnl, 0);
  const totalVivo = totalRealizado + totalFlutuante;
  const pctVivo = totalCapital > 0 ? (totalVivo / totalCapital) * 100 : 0;

  // Cria o portfólio raiz do laboratório: CoinTech2u "millionaire" às claras,
  // 20x em DOGE long+short, 12 camadas dobrando volume (base $0,57 → ~$2.334 de grade).
  async function criarRaiz() {
    setCriando(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("sessão expirada");
      const { data: pid, error } = await (supabase as any).rpc("criar_portfolio_completo", {
        p_user_id: u.user.id,
        p_nome: "LAB CoinTech2u raiz",
        p_capital: 2000,
        p_modo: "agressivo",
        p_hedge: false,           // Hyperliquid é one-way; long+short vem do campo posicao
        p_execucao_modo: "dry_run",
        p_credential_id: null,
        p_filtro_tendencia: false,
        p_stop_loss_pct: 100,     // sandbox: sem stop, queremos ver a grade inteira respirar
        p_moedas: ["DOGEUSDT"],
        p_estrategia: "millionaire_lab",
        p_first_long: 0.57,
        p_first_short: 0.57,
        p_alavancagem: 10,        // a RPC trava em 10x; subimos pra 20x logo abaixo
        p_dobrar_long: false,
        p_dobrar_short: false,
      });
      if (error) throw error;

      // is_lab PRIMEIRO: é ele que libera o teto de 25x no guard de alavancagem.
      const { error: labErr } = await (supabase as any)
        .from("portfolios").update({ is_lab: true }).eq("id", pid);
      if (labErr) throw labErr;

      const { error: mcErr } = await (supabase as any)
        .from("moedas_config")
        .update({ alavancagem: 20, posicao: "long+short", estrategia: "millionaire_lab" })
        .eq("portfolio_id", pid);
      if (mcErr) throw mcErr;

      toast.success("LAB CoinTech2u raiz criado — 20x DOGE, 12 camadas, simulação pura.");
      load();
    } catch (e) {
      toast.error(`Falha ao criar: ${(e as Error).message}`);
    } finally {
      setCriando(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-3 pb-24 pt-4 sm:px-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FlaskConical size={18} className="text-[#c084fc]" />
          <h1 className="font-display text-[17px]">LAB</h1>
          <LabBadge withIcon={false} />
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => load()} className="inline-flex items-center gap-1.5 rounded-[8px] border border-[color:var(--border)] px-2.5 py-1.5 text-[10px] caps text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">
            <RefreshCw size={11} /> atualizar
          </button>
          <ResetAllButton portfoliosAtivos={ports.length} scope="lab" />
        </div>
      </header>

      <p className="mt-2 rounded-[10px] border border-[#a855f7]/25 bg-[#a855f7]/5 p-2.5 text-[11.5px] leading-relaxed text-[color:var(--fg-secondary)]">
        Sandbox de <b className="text-[#c084fc]">simulação pura</b>. Nada aqui envia ordem para corretora — nem se você anexar
        credencial: o banco força simulação e o executor recusa credencial de portfólio LAB. Estes números <b>não entram</b> no
        dashboard, nos relatórios, no comparativo nem no ao vivo. Alavancagem liberada até <b>25x</b> só aqui.
      </p>

      {/* Mini-dashboard do laboratório */}
      <section className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Card label="capital em teste" value={money(totalCapital)} />
        <Card
          label="resultado vivo"
          value={money(totalVivo)}
          sub={`${pctVivo >= 0 ? "+" : ""}${pctVivo.toFixed(2)}%`}
          tone={totalVivo >= 0 ? "win" : "loss"}
        />
        <Card label="realizado · flutuante" value={`${money(totalRealizado)} · ${money(totalFlutuante)}`} small />
        <Card
          label="assertividade"
          value={stats.total > 0 ? `${stats.winRate.toFixed(0)}%` : "—"}
          sub={stats.total > 0 ? `${stats.wins}/${stats.total} fechamentos` : "sem amostra"}
        />
      </section>

      {/* Portfólios do laboratório */}
      <section className="mt-4">
        <div className="caps mb-2 text-[10px] text-[color:var(--fg-muted)]">portfólios do laboratório</div>
        {loading ? (
          <div className="rounded-[12px] border border-[color:var(--border)] p-6 text-center text-[12px] text-[color:var(--fg-muted)]">carregando…</div>
        ) : ports.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-[#a855f7]/30 p-6 text-center">
            <p className="text-[12.5px] text-[color:var(--fg-secondary)]">Nenhum experimento rodando ainda.</p>
            <button
              type="button" onClick={criarRaiz} disabled={criando}
              className="mt-3 inline-flex items-center gap-1.5 rounded-[8px] border border-[#a855f7]/50 bg-[#a855f7]/10 px-3 py-2 text-[11px] caps text-[#c084fc] hover:bg-[#a855f7]/20 disabled:opacity-40"
            >
              <Plus size={12} /> {criando ? "criando…" : "criar LAB CoinTech2u raiz"}
            </button>
            <p className="mt-2 text-[10.5px] text-[color:var(--fg-muted)]">
              $2.000 · DOGE long+short · 20x · 12 camadas dobrando volume (grade ~$2.334)
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {ports.map((p) => {
              const u = unreal[p.id] ?? { pnl: 0, abertas: 0 };
              const vivo = Number(p.lucro_acumulado ?? 0) + u.pnl;
              const pct = Number(p.capital_usd) > 0 ? (vivo / Number(p.capital_usd)) * 100 : 0;
              const maxLev = Math.max(0, ...cfgs.filter((c) => c.portfolio_id === p.id).map((c) => Number(c.alavancagem ?? 0)));
              return (
                <Link
                  key={p.id} to="/portfolio/$id" params={{ id: p.id }}
                  className="flex items-center justify-between gap-3 rounded-[12px] border border-[#a855f7]/25 bg-[color:var(--card)] p-3 transition hover:border-[#a855f7]/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px]">{p.nome}</span>
                      <LabBadge withIcon={false} />
                    </div>
                    <div className="mono mt-0.5 text-[10.5px] text-[color:var(--fg-muted)]">
                      ${Number(p.capital_usd).toFixed(0)} · {maxLev > 0 ? `${maxLev}x` : "—"} · {u.abertas} posição(ões) aberta(s)
                      {p.kill_switch ? " · ⛔ parado" : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right">
                      <div className={`mono text-[13px] ${vivo >= 0 ? "text-[color:var(--win)]" : "text-[color:var(--loss)]"}`}>
                        {money(vivo)}
                      </div>
                      <div className={`mono flex items-center justify-end gap-0.5 text-[10px] ${vivo >= 0 ? "text-[color:var(--win)]" : "text-[color:var(--loss)]"}`}>
                        {vivo >= 0 ? <TrendingUp size={9} /> : <TrendingDown size={9} />}
                        {pct >= 0 ? "+" : ""}{pct.toFixed(2)}%
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-[color:var(--fg-muted)]" />
                  </div>
                </Link>
              );
            })}
            <button
              type="button" onClick={criarRaiz} disabled={criando}
              className="w-full rounded-[10px] border border-dashed border-[#a855f7]/30 py-2 text-[10.5px] caps text-[#c084fc]/80 hover:border-[#a855f7]/60 disabled:opacity-40"
            >
              <Plus size={11} className="mr-1 inline" /> {criando ? "criando…" : "novo experimento (CoinTech2u raiz)"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function Card({ label, value, sub, tone, small }: { label: string; value: string; sub?: string; tone?: "win" | "loss"; small?: boolean }) {
  const color = tone === "win" ? "text-[color:var(--win)]" : tone === "loss" ? "text-[color:var(--loss)]" : "text-[color:var(--foreground)]";
  return (
    <div className="rounded-[12px] border border-[color:var(--border)] bg-[color:var(--card)] p-2.5">
      <div className="caps text-[9px] text-[color:var(--fg-muted)]">{label}</div>
      <div className={`mono mt-1 ${small ? "text-[11.5px]" : "text-[15px]"} ${color}`}>{value}</div>
      {sub && <div className={`mono mt-0.5 text-[10px] ${color} opacity-80`}>{sub}</div>}
    </div>
  );
}
