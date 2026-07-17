import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Radar, ArrowUp, ArrowDown, Check, AlertTriangle } from "lucide-react";
import { ExecBadge, FakeChip, isReal, type ExecMode } from "@/components/ExecBadge";
import { camadasTotais, type Estrategia } from "@/lib/estrategias";
import { CandleChart } from "@/components/CandleChart";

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
  const [feedOpen, setFeedOpen] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setFeedOpen(localStorage.getItem("aovivo.feedOpen") !== "0");
  }, []);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("aovivo.feedOpen", feedOpen ? "1" : "0");
  }, [feedOpen]);

  // atualiza labels "há Xs" a cada 1s
  useEffect(() => {
    const i = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(i);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [{ data: ps, error: pErr }, { data: est }] = await Promise.all([
        supabase.from("portfolios").select("id, nome, execucao_modo, max_so_override, tp_pct_override, stop_loss_pct").eq("ativo", true).is("archived_at", null).order("nome"),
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
    <div className="pb-6 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[color:var(--accent-gold)] opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[color:var(--accent-gold)]" />
          </div>
          <h1 className="caps text-sm truncate" style={{ letterSpacing: "0.15em" }}>ao vivo</h1>
          <Radar size={14} className="text-[color:var(--fg-secondary)] shrink-0" />
        </div>
        <div className="tabular text-[10px] text-[color:var(--fg-secondary)] shrink-0">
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

      {/* 1. POSIÇÕES ABERTAS — o mais importante primeiro */}
      <PositionsPanel
        portfolios={portfolios}
        moedas={moedas}
        cfgs={cfgs}
        bases={bases}
        snaps={snaps}
        estMap={estMap}
      />

      {/* 1b. GRÁFICO DE VELAS por portfólio */}
      {portfolios.map((p) => {
        const syms = Array.from(new Set(cfgs.filter((c) => c.portfolio_id === p.id).map((c) => c.symbol))).sort();
        if (syms.length === 0) return null;
        return (
          <section key={`chart-${p.id}`} className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{p.nome} · velas</span>
              <ExecBadge modo={p.execucao_modo} />
            </div>
            <CandleChart portfolioId={p.id} symbols={syms} estMap={estMap} />
          </section>
        );
      })}

      {/* 3. FEED de eventos (agrupado) */}
      <FeedPanel eventos={eventos} pMap={pMap} />

      {/* 4. SNAPSHOTS / saúde do engine — colapsável (diagnóstico) */}
      <SnapshotsPanel portfolios={portfolios} groups={groups} />
    </div>
  );
}

// ============================================================================
// Feed agrupado: coalesce mensagens repetidas em "×N · última há Xm".
// ============================================================================
function FeedPanel({ eventos, pMap }: { eventos: Evento[]; pMap: Map<string, Portfolio> }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const v = localStorage.getItem("aovivo.feedOpen");
    if (v !== null) setOpen(v === "1");
  }, []);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("aovivo.feedOpen", open ? "1" : "0");
  }, [open]);

  type Grupo = { key: string; portfolio_id: string; nivel: string; mensagem: string; count: number; latest: string; ids: string[] };
  const grupos = useMemo(() => {
    const map = new Map<string, Grupo>();
    for (const e of eventos) {
      const k = `${e.portfolio_id}|${e.nivel}|${e.mensagem}`;
      const g = map.get(k);
      if (!g) map.set(k, { key: k, portfolio_id: e.portfolio_id, nivel: e.nivel, mensagem: e.mensagem, count: 1, latest: e.created_at, ids: [e.id] });
      else { g.count += 1; if (e.created_at > g.latest) g.latest = e.created_at; g.ids.push(e.id); }
    }
    return [...map.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  }, [eventos]);

  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 caps text-[10px] text-[color:var(--fg-secondary)] hover:text-[color:var(--fg-primary)] transition-colors shrink-0"
          aria-expanded={open}
          style={{ letterSpacing: "0.15em" }}
        >
          <span>eventos recentes</span>
          <span className="tabular text-[9px] rounded-sm border border-[color:var(--border)] px-1.5 py-0.5 text-[color:var(--fg-primary)]">
            {grupos.length}
          </span>
          <span className="tabular text-[10px]">{open ? "▾" : "▸"}</span>
        </button>
        <div className="h-px flex-1 bg-[color:var(--hairline)]" />
      </div>
      {open && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {grupos.length === 0 && (
            <div className="rounded-[8px] border border-dashed border-[color:var(--border)] p-3 text-[11px] text-[color:var(--fg-secondary)]">
              Sem eventos recentes.
            </div>
          )}
          {grupos.map((g) => {
            const p = pMap.get(g.portfolio_id);
            const color =
              g.nivel === "error" ? "border-l-[color:var(--loss)]"
                : g.nivel === "warn" ? "border-l-[color:var(--accent-gold)]"
                  : "border-l-[color:var(--border)]";
            return (
              <div
                key={g.key}
                className={`animate-in fade-in rounded-[6px] border border-[color:var(--border)] border-l-2 ${color} bg-[color:var(--card)]/60 px-2.5 py-1.5`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="caps text-[9px] text-[color:var(--fg-secondary)] truncate">
                    {p?.nome ?? "—"} {p && <FakeChip modo={p.execucao_modo} />}
                  </span>
                  <span className="tabular text-[9px] text-[color:var(--fg-secondary)] shrink-0">
                    {g.count > 1 ? `×${g.count} · última há ${fmtAgo(g.latest)}` : `há ${fmtAgo(g.latest)}`}
                  </span>
                </div>
                <div className="mt-0.5 text-[11.5px] leading-snug break-words">{g.mensagem}</div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ============================================================================
// Snapshots — bloco colapsado por padrão (é diagnóstico, não operação).
// ============================================================================
function SnapshotsPanel({ portfolios, groups }: { portfolios: Portfolio[]; groups: Map<string, Snap[]> }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const v = localStorage.getItem("aovivo.snapsOpen");
    if (v !== null) setOpen(v === "1");
  }, []);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("aovivo.snapsOpen", open ? "1" : "0");
  }, [open]);

  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 caps text-[10px] text-[color:var(--fg-secondary)] hover:text-[color:var(--fg-primary)] transition-colors shrink-0"
          aria-expanded={open}
          style={{ letterSpacing: "0.15em" }}
        >
          <span>saúde do motor · diagnóstico</span>
          <span className="tabular text-[10px]">{open ? "▾" : "▸"}</span>
        </button>
        <div className="h-px flex-1 bg-[color:var(--hairline)]" />
      </div>
      {open && (
        <div className="space-y-6">
          {portfolios.map((p) => {
            const rows = groups.get(p.id) ?? [];
            return (
              <div key={p.id}>
                <div className="mb-2 flex items-center gap-2">
                  <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{p.nome}</span>
                  <ExecBadge modo={p.execucao_modo} />
                </div>
                {rows.length === 0 ? (
                  <div className="rounded-[10px] border border-[color:var(--border)] p-4 text-[12px] text-[color:var(--fg-secondary)]">
                    Aguardando primeiro tick para as moedas deste portfólio…
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {rows.map((s) => (
                      <SnapCard key={`${s.portfolio_id}:${s.symbol}`} s={s} portfolio={p} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function SectionDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <div className="caps text-[10px] text-[color:var(--fg-secondary)] shrink-0" style={{ letterSpacing: "0.15em" }}>{label}</div>
      <div className="h-px flex-1 bg-[color:var(--hairline)]" />
    </div>
  );
}

// ============================================================================
// Painel POSIÇÕES · tabela estilo Bybit com ciclos ativos dos dois portfólios.
// Read-only; PnL flutuante recalculado com o preço vivo do tick_snapshot.
// ============================================================================

type Row = {
  key: string;
  portfolio: Portfolio;
  moeda: Moeda;
  cfg: MoedaCfg | undefined;
  est: Estrategia | undefined;
  basePrice: number | null;
  livePrice: number | null;
};

function PositionsPanel({
  portfolios, moedas, cfgs, bases, snaps, estMap,
}: {
  portfolios: Portfolio[];
  moedas: Moeda[];
  cfgs: MoedaCfg[];
  bases: BaseOrdem[];
  snaps: Snap[];
  estMap: Map<string, Estrategia>;
}) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const v = localStorage.getItem("aovivo.positionsOpen");
    if (v !== null) setOpen(v === "1");
  }, []);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("aovivo.positionsOpen", open ? "1" : "0");
  }, [open]);

  const rows: Row[] = useMemo(() => {
    const cfgMap = new Map(cfgs.map((c) => [`${c.portfolio_id}:${c.symbol}`, c]));
    const snapMap = new Map(snaps.map((s) => [`${s.portfolio_id}:${s.symbol}`, s]));
    const pMap = new Map(portfolios.map((p) => [p.id, p]));

    // Última base por (portfolio, symbol, lado) — bases já vem DESC.
    const baseMap = new Map<string, number>();
    for (const b of bases) {
      const k = `${b.portfolio_id}:${b.symbol}:${b.lado ?? ""}`;
      if (!baseMap.has(k) && b.preco != null) baseMap.set(k, Number(b.preco));
    }

    return moedas
      .filter((m) => m.ciclo_ativo)
      .map((m): Row | null => {
        const p = pMap.get(m.portfolio_id);
        if (!p) return null;
        const cfg = cfgMap.get(`${m.portfolio_id}:${m.symbol}`);
        const est = cfg ? estMap.get(cfg.estrategia) : undefined;
        const snap = snapMap.get(`${m.portfolio_id}:${m.symbol}`);
        const baseKey = `${m.portfolio_id}:${m.symbol}:${m.lado ?? ""}`;
        const basePrice = baseMap.get(baseKey) ?? (m.so_usadas === 0 ? Number(m.preco_medio) : null);
        return {
          key: m.id, portfolio: p, moeda: m, cfg, est,
          basePrice: basePrice != null && Number.isFinite(basePrice) ? basePrice : null,
          livePrice: snap?.price != null ? Number(snap.price) : null,
        };
      })
      .filter((r): r is Row => r !== null)
      .sort((a, b) => a.portfolio.nome.localeCompare(b.portfolio.nome) || a.moeda.symbol.localeCompare(b.moeda.symbol));
  }, [moedas, cfgs, bases, snaps, estMap, portfolios]);

  return (
    <section>
      <div className="flex items-center gap-2 mb-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 caps text-[10px] text-[color:var(--fg-secondary)] hover:text-[color:var(--fg-primary)] transition-colors shrink-0"
          aria-expanded={open}
          style={{ letterSpacing: "0.15em" }}
        >
          <span>posições abertas</span>
          <span className="tabular text-[9px] rounded-sm border border-[color:var(--border)] px-1.5 py-0.5 text-[color:var(--fg-primary)]">
            {rows.length}
          </span>
          <span className="tabular text-[10px]">{open ? "▾" : "▸"}</span>
        </button>
        <div className="h-px flex-1 bg-[color:var(--hairline)]" />
      </div>

      {rows.length === 0 && (
        <div className="rounded-[10px] border border-dashed border-[color:var(--border)] p-6 text-center text-[12px] text-[color:var(--fg-secondary)]">
          Nenhuma posição aberta — os robôs estão aguardando ponto de entrada.
        </div>
      )}

      {open && rows.length > 0 && (
        <>
          {/* Desktop: tabela */}
          <div className="hidden md:block overflow-x-auto rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)]/40">
            <table className="min-w-[980px] w-full text-[11.5px]">
              <thead className="bg-[color:var(--background)]/60 text-[color:var(--fg-secondary)]">
                <tr className="text-left">
                  <Th>Moeda</Th>
                  <Th className="text-right">Tamanho</Th>
                  <Th className="text-right">Entrada</Th>
                  <Th className="text-right">Preço médio</Th>
                  <Th className="text-right">TP</Th>
                  <Th className="text-right">SL</Th>
                  <Th className="text-center">Camadas</Th>
                  <Th className="text-right">PnL flutuante</Th>
                  <Th className="text-center">Bybit</Th>
                  <Th>Portfólio</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => <PositionRow key={r.key} row={r} />)}
              </tbody>
            </table>
          </div>
          {/* Mobile: cards */}
          <div className="md:hidden grid gap-2">
            {rows.map((r) => <PositionCardMobile key={r.key} row={r} />)}
          </div>
        </>
      )}
    </section>
  );
}

function Th({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <th className={`px-3 py-2 caps text-[9px] font-medium ${className}`}>{children}</th>;
}
function Td({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-3 py-2 align-middle ${className}`}>{children}</td>;
}

function fmtPrice(n: number | null | undefined, digits = 6): string {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: digits });
}
function fmtUsd(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function PositionRow({ row }: { row: Row }) {
  const { portfolio, moeda, cfg, est, basePrice, livePrice } = row;
  const isShort = moeda.lado === "short";
  const avg = Number(moeda.preco_medio ?? 0);
  const qty = Number(moeda.qtd_total ?? 0);
  const notional = livePrice && qty ? livePrice * qty : null;

  const tpPct = portfolio.tp_pct_override != null ? Number(portfolio.tp_pct_override) : (est ? Number(est.tp_pct) : null);
  const tpPrice = tpPct != null && avg > 0 ? (isShort ? avg * (1 - tpPct / 100) : avg * (1 + tpPct / 100)) : null;

  const slUsd = cfg?.sl_usd != null ? Number(cfg.sl_usd) : null;
  const slPrice = slUsd != null && slUsd > 0 && qty > 0 && avg > 0
    ? (isShort ? avg + slUsd / qty : avg - slUsd / qty)
    : null;

  const totalCamadas = est ? camadasTotais(est, portfolio.max_so_override) : (Array.isArray(moeda.grade) ? moeda.grade.length + 1 : null);
  const usadas = (moeda.so_usadas ?? 0) + 1; // base conta como camada 1

  // PnL flutuante = (livePrice - avg) × qty para long; invertido para short.
  const pnlUsd = livePrice != null && avg > 0 && qty > 0
    ? (isShort ? (avg - livePrice) : (livePrice - avg)) * qty
    : null;
  const pnlPct = livePrice != null && avg > 0
    ? (isShort ? (avg - livePrice) / avg : (livePrice - avg) / avg) * 100
    : null;
  const pnlColor = pnlUsd == null ? "text-[color:var(--fg-secondary)]"
    : pnlUsd > 0 ? "text-[color:var(--profit)]"
    : pnlUsd < 0 ? "text-[color:var(--loss)]"
    : "text-[color:var(--fg-secondary)]";

  const isNative = portfolio.execucao_modo === "testnet" || portfolio.execucao_modo === "mainnet";
  const reconciled = moeda.reconcile_status === "synced";
  const drifted = moeda.reconcile_status === "drift";

  return (
    <tr className="border-t border-[color:var(--border)]/60 hover:bg-[color:var(--background)]/40">
      <Td>
        <div className="flex items-center gap-1.5">
          <span className="caps text-[11px]">{moeda.symbol}</span>
          <span className={`inline-flex items-center rounded-sm border px-1 py-[1px] caps text-[8.5px] leading-none ${
            isShort
              ? "border-[color:var(--loss)]/40 text-[color:var(--loss)]"
              : "border-[color:var(--profit)]/40 text-[color:var(--profit)]"
          }`}>
            {isShort ? "short" : "long"}
          </span>
        </div>
      </Td>
      <Td className="text-right font-mono tabular">
        <div>{qty > 0 ? qty.toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—"}</div>
        <div className="text-[9.5px] text-[color:var(--fg-secondary)]">
          {notional != null ? `$${notional.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "—"}
        </div>
      </Td>
      <Td className="text-right font-mono tabular">{basePrice != null ? fmtPrice(basePrice) : "—"}</Td>
      <Td className="text-right font-mono tabular">{avg > 0 ? fmtPrice(avg) : "—"}</Td>
      <Td className="text-right font-mono tabular text-[color:var(--profit)]/90">{tpPrice != null ? fmtPrice(tpPrice) : "—"}</Td>
      <Td className="text-right font-mono tabular text-[color:var(--loss)]/90">{slPrice != null ? fmtPrice(slPrice) : "—"}</Td>
      <Td className="text-center tabular">
        {totalCamadas != null ? `${usadas}/${totalCamadas}` : "—"}
      </Td>
      <Td className={`text-right font-mono tabular ${pnlColor}`}>
        <div>{fmtUsd(pnlUsd)}</div>
        <div className="text-[9.5px] opacity-80">
          {pnlPct != null ? `${pnlPct > 0 ? "+" : pnlPct < 0 ? "−" : ""}${Math.abs(pnlPct).toFixed(2)}%` : "—"}
        </div>
      </Td>
      <Td className="text-center">
        {!isNative ? (
          <span className="text-[10px] text-[color:var(--fg-secondary)]/60">—</span>
        ) : reconciled ? (
          <span
            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-emerald-400/40 text-emerald-400"
            title={moeda.reconcile_checked_at ? `Sincronizado com a Bybit · há ${fmtAgo(moeda.reconcile_checked_at)}` : "Sincronizado com a Bybit"}
          >
            <Check size={12} />
          </span>
        ) : drifted ? (
          <span
            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[color:var(--accent-gold)]/60 text-[color:var(--accent-gold)]"
            title={`Divergência local × Bybit${moeda.reconcile_note ? ` · ${moeda.reconcile_note}` : ""}`}
          >
            <AlertTriangle size={12} />
          </span>
        ) : (
          <span
            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[color:var(--border)] text-[color:var(--fg-secondary)]"
            title="Ainda não conferido nesta sessão"
          >
            ·
          </span>
        )}
      </Td>
      <Td>
        <div className="flex items-center gap-1">
          <span className="text-[10.5px] text-[color:var(--fg-secondary)]">{portfolio.nome}</span>
          {!isReal(portfolio.execucao_modo) && <FakeChip modo={portfolio.execucao_modo} />}
        </div>
      </Td>
    </tr>
  );
}

// Card mobile equivalente ao PositionRow — mesma info, layout empilhado
function PositionCardMobile({ row }: { row: Row }) {
  const { portfolio, moeda, cfg, est, basePrice, livePrice } = row;
  const isShort = moeda.lado === "short";
  const avg = Number(moeda.preco_medio ?? 0);
  const qty = Number(moeda.qtd_total ?? 0);
  const notional = livePrice && qty ? livePrice * qty : null;
  const tpPct = portfolio.tp_pct_override != null ? Number(portfolio.tp_pct_override) : (est ? Number(est.tp_pct) : null);
  const tpPrice = tpPct != null && avg > 0 ? (isShort ? avg * (1 - tpPct / 100) : avg * (1 + tpPct / 100)) : null;
  const slUsd = cfg?.sl_usd != null ? Number(cfg.sl_usd) : null;
  const slPrice = slUsd != null && slUsd > 0 && qty > 0 && avg > 0
    ? (isShort ? avg + slUsd / qty : avg - slUsd / qty) : null;
  const totalCamadas = est ? camadasTotais(est, portfolio.max_so_override) : (Array.isArray(moeda.grade) ? moeda.grade.length + 1 : null);
  const usadas = (moeda.so_usadas ?? 0) + 1;
  const pnlUsd = livePrice != null && avg > 0 && qty > 0
    ? (isShort ? (avg - livePrice) : (livePrice - avg)) * qty : null;
  const pnlPct = livePrice != null && avg > 0
    ? (isShort ? (avg - livePrice) / avg : (livePrice - avg) / avg) * 100 : null;
  const pnlColor = pnlUsd == null ? "text-[color:var(--fg-secondary)]"
    : pnlUsd > 0 ? "text-[color:var(--profit)]"
    : pnlUsd < 0 ? "text-[color:var(--loss)]" : "text-[color:var(--fg-secondary)]";

  return (
    <div className="rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)]/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="caps text-[12px] truncate">{moeda.symbol}</span>
          <span className={`shrink-0 inline-flex items-center rounded-sm border px-1 py-[1px] caps text-[8.5px] leading-none ${
            isShort ? "border-[color:var(--loss)]/40 text-[color:var(--loss)]" : "border-[color:var(--profit)]/40 text-[color:var(--profit)]"
          }`}>{isShort ? "short" : "long"}</span>
        </div>
        <div className={`text-right font-mono tabular ${pnlColor} shrink-0`}>
          <div className="text-[13px] leading-none">{fmtUsd(pnlUsd)}</div>
          <div className="text-[9.5px] opacity-80 mt-0.5">
            {pnlPct != null ? `${pnlPct > 0 ? "+" : pnlPct < 0 ? "−" : ""}${Math.abs(pnlPct).toFixed(2)}%` : "—"}
          </div>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
        <MobileStat label="Entrada" value={basePrice != null ? fmtPrice(basePrice) : "—"} />
        <MobileStat label="Preço médio" value={avg > 0 ? fmtPrice(avg) : "—"} />
        <MobileStat label="TP" value={tpPrice != null ? fmtPrice(tpPrice) : "—"} className="text-[color:var(--profit)]/90" />
        <MobileStat label="SL" value={slPrice != null ? fmtPrice(slPrice) : "—"} className="text-[color:var(--loss)]/90" />
        <MobileStat label="Tamanho" value={qty > 0 ? `${qty.toLocaleString("en-US", { maximumFractionDigits: 4 })}${notional != null ? ` · $${notional.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : ""}` : "—"} />
        <MobileStat label="Camadas" value={totalCamadas != null ? `${usadas}/${totalCamadas}` : "—"} />
      </div>

      <div className="mt-2 pt-2 border-t border-[color:var(--hairline)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-[10.5px] text-[color:var(--fg-secondary)] truncate">{portfolio.nome}</span>
          {!isReal(portfolio.execucao_modo) && <FakeChip modo={portfolio.execucao_modo} />}
        </div>
      </div>
    </div>
  );
}

function MobileStat({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className="min-w-0">
      <div className="caps text-[9px] text-[color:var(--fg-secondary)]">{label}</div>
      <div className={`font-mono tabular text-[11.5px] truncate ${className}`}>{value}</div>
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
