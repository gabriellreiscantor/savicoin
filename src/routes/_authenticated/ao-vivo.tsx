import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Radar, ArrowUp, ArrowDown, Check, AlertTriangle } from "lucide-react";
import { ExecBadge, FakeChip, isReal, type ExecMode } from "@/components/ExecBadge";
import { camadasTotais, type Estrategia } from "@/lib/estrategias";

export const Route = createFileRoute("/_authenticated/ao-vivo")({
  ssr: false,
  head: () => ({ meta: [{ title: "Ao vivo · SaviCoin" }] }),
  component: AoVivo,
});

type Snap = {
  portfolio_id: string;
  symbol: string;
  price: number | null;
  rsi: number | null;
  sma168: number | null;
  dist_sma_pct: number | null;
  funding_rate: number | null;
  decisao: string | null;
  ciclo_ativo: boolean | null;
  so_usadas: number | null;
  updated_at: string;
};

type Portfolio = { id: string; nome: string; execucao_modo: ExecMode; rsi_entrada?: number | null; max_so_override: number | null; tp_pct_override: number | null; stop_loss_pct: number };
type Evento = { id: string; portfolio_id: string; nivel: string; mensagem: string; created_at: string };

type Moeda = {
  id: string; portfolio_id: string; symbol: string;
  ciclo_ativo: boolean; lado: string | null;
  preco_medio: number | null; qtd_total: number | null; so_usadas: number;
  grade: any[] | null;
  reconcile_status: string | null; reconcile_note: string | null; reconcile_checked_at: string | null;
  last_tick_at: string | null;
};

type MoedaCfg = { portfolio_id: string; symbol: string; estrategia: string; sl_usd: number | null };
type BaseOrdem = { portfolio_id: string; symbol: string; lado: string | null; preco: number | null; created_at: string };

function fmtAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}

function AoVivo() {
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [moedas, setMoedas] = useState<Moeda[]>([]);
  const [cfgs, setCfgs] = useState<MoedaCfg[]>([]);
  const [bases, setBases] = useState<BaseOrdem[]>([]);
  const [estMap, setEstMap] = useState<Map<string, Estrategia>>(new Map());
  const [tick, setTick] = useState(0);

  // atualiza labels "há Xs" a cada 1s
  useEffect(() => {
    const i = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(i);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [{ data: ps, error: pErr }, { data: est }] = await Promise.all([
        supabase.from("portfolios").select("id, nome, execucao_modo, max_so_override, tp_pct_override, stop_loss_pct").order("nome"),
        supabase.from("config_estrategias").select("*"),
      ]);
      if (pErr) console.error("[ao-vivo] portfolios query:", pErr);
      if (!mounted) return;
      setPortfolios((ps as any) ?? []);
      setEstMap(new Map(((est as any[]) ?? []).map((e) => [e.estrategia, e as Estrategia])));
      const ids = (ps ?? []).map((p: any) => p.id);
      if (ids.length === 0) return;
      const [{ data: sn }, { data: ev }, { data: me }, { data: mc }, { data: ord }] = await Promise.all([
        supabase.from("tick_snapshot").select("*").in("portfolio_id", ids),
        supabase.from("eventos_log")
          .select("id, portfolio_id, nivel, mensagem, created_at")
          .in("portfolio_id", ids).order("created_at", { ascending: false }).limit(20),
        supabase.from("moedas_estado")
          .select("id, portfolio_id, symbol, ciclo_ativo, lado, preco_medio, qtd_total, so_usadas, grade, reconcile_status, reconcile_note, reconcile_checked_at, last_tick_at")
          .in("portfolio_id", ids),
        supabase.from("moedas_config").select("portfolio_id, symbol, estrategia, sl_usd").in("portfolio_id", ids),
        supabase.from("ordens_log").select("portfolio_id, symbol, lado, preco, created_at")
          .in("portfolio_id", ids).eq("tipo", "base").order("created_at", { ascending: false }).limit(200),
      ]);
      if (!mounted) return;
      setSnaps((sn as any) ?? []);
      setEventos((ev as any) ?? []);
      setMoedas((me as any) ?? []);
      setCfgs((mc as any) ?? []);
      setBases((ord as any) ?? []);
    })();

    const chSnap = supabase
      .channel("live-snap")
      .on("postgres_changes", { event: "*", schema: "public", table: "tick_snapshot" }, (p: any) => {
        const row = p.new as Snap;
        if (!row) return;
        setSnaps((prev) => {
          const i = prev.findIndex((r) => r.portfolio_id === row.portfolio_id && r.symbol === row.symbol);
          if (i < 0) return [...prev, row];
          const cp = prev.slice(); cp[i] = row; return cp;
        });
      })
      .subscribe();

    const chMe = supabase
      .channel("live-moedas")
      .on("postgres_changes", { event: "*", schema: "public", table: "moedas_estado" }, (p: any) => {
        const row = p.new as Moeda;
        if (!row) return;
        setMoedas((prev) => {
          const i = prev.findIndex((r) => r.id === row.id);
          if (i < 0) return [...prev, row];
          const cp = prev.slice(); cp[i] = row; return cp;
        });
      })
      .subscribe();

    const chEv = supabase
      .channel("live-ev")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "eventos_log" }, (p: any) => {
        const row = p.new as Evento;
        if (!row) return;
        setEventos((prev) => [row, ...prev].slice(0, 20));
      })
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(chSnap);
      supabase.removeChannel(chMe);
      supabase.removeChannel(chEv);
    };
  }, []);

  const pMap = useMemo(() => new Map(portfolios.map((p) => [p.id, p])), [portfolios]);
  const groups = useMemo(() => {
    const g = new Map<string, Snap[]>();
    for (const s of snaps) {
      if (!pMap.has(s.portfolio_id)) continue;
      const arr = g.get(s.portfolio_id) ?? [];
      arr.push(s);
      g.set(s.portfolio_id, arr);
    }
    for (const arr of g.values()) arr.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return g;
  }, [snaps, pMap]);

  const mostRecent = snaps.reduce<string | null>(
    (acc, s) => (!acc || s.updated_at > acc ? s.updated_at : acc),
    null,
  );

  return (
    <div className="pb-6">
      <header className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[color:var(--accent-gold)] opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[color:var(--accent-gold)]" />
          </div>
          <h1 className="caps text-sm" style={{ letterSpacing: "0.15em" }}>ao vivo</h1>
          <Radar size={14} className="text-[color:var(--fg-secondary)]" />
        </div>
        <div className="tabular text-[10px] text-[color:var(--fg-secondary)]">
          {mostRecent ? `pulso · há ${fmtAgo(mostRecent)}` : "aguardando primeiro tick…"}
          <span className="hidden">{tick}</span>
        </div>
      </header>

      {portfolios.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-[color:var(--border)] p-8 text-center text-[13px] text-[color:var(--fg-secondary)]">
          Nenhum portfólio ativo. Crie um em <span className="text-[color:var(--accent-gold)]">Novo</span>.
        </div>
      ) : snaps.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-[10px] border border-dashed border-[color:var(--border)] p-8 text-[13px] text-[color:var(--fg-secondary)]">
          <span className="inline-block h-3 w-3 animate-spin rounded-full border border-[color:var(--fg-secondary)] border-t-[color:var(--accent-gold)]" />
          Motor rodando — primeiro snapshot em até 1 min.
        </div>
      ) : null}

      <div className="grid gap-5 md:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {portfolios.map((p) => {
            const rows = groups.get(p.id) ?? [];
            return (
              <section key={p.id}>
                <div className="mb-2 flex items-center gap-2">
                  <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{p.nome}</span>
                  <ExecBadge modo={p.execucao_modo} />
                </div>
                {rows.length === 0 ? (
                  <div className="rounded-[10px] border border-[color:var(--border)] p-4 text-[12px] text-[color:var(--fg-secondary)]">
                    Aguardando primeiro tick para as moedas deste portfólio…
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {rows.map((s) => (
                      <SnapCard key={`${s.portfolio_id}:${s.symbol}`} s={s} portfolio={p} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        <aside>
          <div className="mb-2 caps text-[10px] text-[color:var(--fg-secondary)]">feed · últimos 20</div>
          <div className="space-y-1.5">
            {eventos.length === 0 && (
              <div className="rounded-[8px] border border-dashed border-[color:var(--border)] p-3 text-[11px] text-[color:var(--fg-secondary)]">
                Sem eventos recentes.
              </div>
            )}
            {eventos.map((e) => {
              const p = pMap.get(e.portfolio_id);
              const color =
                e.nivel === "error" ? "border-l-[color:var(--loss)]"
                  : e.nivel === "warn" ? "border-l-[color:var(--accent-gold)]"
                    : "border-l-[color:var(--border)]";
              return (
                <div
                  key={e.id}
                  className={`animate-in fade-in slide-in-from-top-1 rounded-[6px] border border-[color:var(--border)] border-l-2 ${color} bg-[color:var(--card)]/60 px-2.5 py-1.5`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="caps text-[9px] text-[color:var(--fg-secondary)]">
                      {p?.nome ?? "—"} {p && <FakeChip modo={p.execucao_modo} />}
                    </span>
                    <span className="tabular text-[9px] text-[color:var(--fg-secondary)]">há {fmtAgo(e.created_at)}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-snug">{e.mensagem}</div>
                </div>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}

function SnapCard({ s, portfolio }: { s: Snap; portfolio: Portfolio }) {
  const rsiLimit = Number(portfolio.rsi_entrada ?? 70);
  const rsi = s.rsi ?? 0;
  const rsiPct = Math.max(0, Math.min(100, (rsi / Math.max(1, rsiLimit)) * 100));
  const rsiHot = rsi >= rsiLimit;
  const dist = s.dist_sma_pct ?? 0;
  const distUp = dist >= 0;
  const priceStr = s.price != null ? s.price.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—";
  return (
    <div className="rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)]/60 p-3">
      <div className="flex items-baseline justify-between">
        <span className="caps text-[11px]">{s.symbol}</span>
        <span className="tabular text-[9px] text-[color:var(--fg-secondary)]">
          há {fmtAgo(s.updated_at)}
          <FakeChip modo={portfolio.execucao_modo} />
        </span>
      </div>
      <div className="mt-1 font-mono text-[22px] leading-none tabular text-[color:var(--foreground)]">
        ${priceStr}
      </div>

      <div className="mt-3 space-y-2">
        <div>
          <div className="flex items-center justify-between text-[10px] text-[color:var(--fg-secondary)]">
            <span>RSI 14</span>
            <span className={`tabular ${rsiHot ? "text-[color:var(--accent-gold)]" : ""}`}>
              {s.rsi != null ? s.rsi.toFixed(1) : "—"} / {rsiLimit}
            </span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-[color:var(--border)]/50">
            <div
              className={`h-full ${rsiHot ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--fg-secondary)]"}`}
              style={{ width: `${rsiPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[color:var(--fg-secondary)]">dist SMA168</span>
          <span className={`tabular flex items-center gap-1 ${distUp ? "text-[color:var(--gain)]" : "text-[color:var(--loss)]"}`}>
            {distUp ? <ArrowUp size={10} /> : <ArrowDown size={10} />}
            {s.dist_sma_pct != null ? `${Math.abs(dist).toFixed(2)}%` : "—"}
          </span>
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[color:var(--fg-secondary)]">funding</span>
          <span className="tabular">
            {s.funding_rate != null ? `${(s.funding_rate * 100).toFixed(4)}%` : "—"}
          </span>
        </div>
      </div>

      <div className="mt-3 rounded-[6px] border border-[color:var(--border)] bg-[color:var(--background)]/60 px-2 py-1.5 text-[11.5px] leading-snug text-[color:var(--foreground)]">
        {s.decisao ?? "—"}
      </div>
    </div>
  );
}
