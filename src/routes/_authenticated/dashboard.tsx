import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor, MODOS_META } from "@/lib/modos";
import { EnginePulse, Sparkline, CountUpNumber, useCascade } from "@/lib/ui";
import { InfoTip } from "@/lib/glossary";
import { ExecBadge, FakeChip, isReal } from "@/components/ExecBadge";
import { PnlCalendarMini } from "@/components/PnlCalendar";
import { piorCasoMargemPortfolio } from "@/lib/estrategias";
import { ChevronRight, Plus, TrendingUp, AlertTriangle, Wallet } from "lucide-react";
import { ResetAllButton } from "@/components/ResetAllButton";

export const Route = createFileRoute("/_authenticated/dashboard")({
  ssr: false,
  component: DashboardPage,
});

type Portfolio = {
  id: string; nome: string; modo: string; capital_usd: number;
  dry_run: boolean; execucao_modo?: string | null; ativo: boolean; parado: boolean; pausado_ate: string | null;
  lucro_acumulado: number; perda_dia: number;
  equity_guard_cut_loss_usd: number | null; profit_guard_transfer_at_usd: number | null;
  hedge_mode?: boolean;
  max_so_override?: number | null;
};

type Ordem = { id: string; portfolio_id: string; pnl_usd: number | null; created_at: string; tipo: string };

function DashboardPage() {
  const [items, setItems] = useState<Portfolio[]>([]);
  const [ordens, setOrdens] = useState<Ordem[]>([]);
  const [cfgs, setCfgs] = useState<Record<string, any[]>>({});
  const [estrategias, setEstrategias] = useState<Record<string, any>>({});
  const [estados, setEstados] = useState<any[]>([]);
  const [snaps, setSnaps] = useState<any[]>([]);
  const [lastTickAt, setLastTickAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const refreshTimer = useRef<number | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    // Portfólios ativos NÃO arquivados primeiro — depois filtramos ordens por eles.
    // Sem esse filtro, ordens de portfólios arquivados (pré-reset ou reset antigo) ainda aparecem no calendário de PnL.
    // `is_lab=false`: o sandbox tem painel próprio em /lab e NUNCA entra nos números sérios.
    const { data: pd } = await supabase
      .from("portfolios").select("*")
      .eq("ativo", true).eq("is_lab", false).is("archived_at", null)
      .order("created_at", { ascending: false });

    const pids = (pd ?? []).map((p: any) => p.id);

    const ordensQuery = pids.length > 0
      ? supabase.from("ordens_log").select("id, portfolio_id, pnl_usd, created_at, tipo").in("portfolio_id", pids).order("created_at", { ascending: false }).limit(1000)
      : Promise.resolve({ data: [] as any[] });

    const [{ data: od }, { data: ed }, { data: cd }, { data: st }, { data: es }, { data: tk }] = await Promise.all([
      ordensQuery,
      supabase.from("eventos_log").select("created_at").order("created_at", { ascending: false }).limit(1),
      supabase.from("moedas_config").select("portfolio_id, symbol, posicao, estrategia, first_order_long_usd, first_order_short_usd, dobrar_long, dobrar_short, alavancagem"),
      supabase.from("config_estrategias").select("*"),
      supabase.from("moedas_estado").select("portfolio_id, symbol, ciclo_ativo, lado, preco_medio, qtd_total"),
      supabase.from("tick_snapshot").select("portfolio_id, symbol, price, updated_at"),
    ]);
    setItems((pd ?? []) as Portfolio[]);
    setOrdens((od ?? []) as Ordem[]);
    setEstados(es ?? []);
    setSnaps(tk ?? []);
    const grouped: Record<string, any[]> = {};
    for (const c of (cd ?? []) as any[]) {
      (grouped[c.portfolio_id] ||= []).push(c);
    }
    setCfgs(grouped);
    const stMap: Record<string, any> = {};
    for (const e of (st ?? []) as any[]) stMap[e.estrategia] = e;
    setEstrategias(stMap);
    const lastO = od?.[0]?.created_at;
    const lastE = ed?.[0]?.created_at;
    const lastSnap = (tk ?? []).reduce<string | null>(
      (acc: string | null, s: any) => (!acc || s.updated_at > acc ? s.updated_at : acc),
      null,
    );
    const cands = [lastO, lastE, lastSnap].filter(Boolean).map((s) => new Date(s as string).getTime());
    setLastTickAt(cands.length ? Math.max(...cands) : null);
    setLoading(false);
  }, []);

  const scheduleLoad = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => loadAll(true), 250);
  }, [loadAll]);


  useEffect(() => {
    loadAll();
    const t = setInterval(() => loadAll(true), 5000);
    const ch = supabase.channel("dash-all")
      .on("postgres_changes", { event: "*", schema: "public", table: "portfolios" }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "ordens_log" }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "eventos_log" }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "moedas_estado" }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "tick_snapshot" }, scheduleLoad)
      .subscribe();
    const onFocus = () => loadAll(true);
    const onVis = () => { if (document.visibilityState === "visible") loadAll(true); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      supabase.removeChannel(ch);
    };
  }, [loadAll, scheduleLoad]);

  // Unrealized PnL (mark-to-market) por portfólio a partir de estados + tick_snapshot + cfgs.
  const unrealizedByPortfolio = useMemo(() => {
    const cfgIdx = new Map<string, any>();
    for (const [pid, list] of Object.entries(cfgs)) for (const c of list) cfgIdx.set(`${pid}|${c.symbol}`, c);
    const snapIdx = new Map<string, any>();
    for (const s of snaps) snapIdx.set(`${s.portfolio_id}|${s.symbol}`, s);
    const out: Record<string, { pnl: number; abertas: number }> = {};
    for (const e of estados) {
      if (!e.ciclo_ativo || !e.preco_medio || !e.qtd_total) continue;
      const cfg = cfgIdx.get(`${e.portfolio_id}|${e.symbol}`);
      const snap = snapIdx.get(`${e.portfolio_id}|${e.symbol}`);
      const price = snap?.price != null ? Number(snap.price) : null;
      if (price == null) continue;
      const avg = Number(e.preco_medio);
      const qty = Number(e.qtd_total);
      const alav = Number(cfg?.alavancagem ?? 1);
      const isShort = e.lado === "short";
      const pnl = ((isShort ? (avg - price) : (price - avg)) / avg) * (avg * qty) * alav;
      const rec = (out[e.portfolio_id] ||= { pnl: 0, abertas: 0 });
      rec.pnl += pnl;
      rec.abertas += 1;
    }
    return out;
  }, [estados, snaps, cfgs]);


  // Separação total: real (mainnet) × testnet × simulação local.
  const realItems = useMemo(() => items.filter((p) => isReal(p.execucao_modo)), [items]);
  const testnetItems = useMemo(() => items.filter((p) => p.execucao_modo === "testnet"), [items]);
  const dryRunItems = useMemo(() => items.filter((p) => !isReal(p.execucao_modo) && p.execucao_modo !== "testnet"), [items]);
  const fakeItems = useMemo(() => [...testnetItems, ...dryRunItems], [testnetItems, dryRunItems]);
  const realIds = useMemo(() => new Set(realItems.map((p) => p.id)), [realItems]);
  const testnetIds = useMemo(() => new Set(testnetItems.map((p) => p.id)), [testnetItems]);
  const dryRunIds = useMemo(() => new Set(dryRunItems.map((p) => p.id)), [dryRunItems]);
  const fakeIds = useMemo(() => new Set(fakeItems.map((p) => p.id)), [fakeItems]);
  const hitRateFake = useMemo(() => {
    // flatten_manual conta como fechamento; win = pnl_usd > 0.
    const closed = ordens.filter((o) => fakeIds.has(o.portfolio_id)
      && (o.tipo === "tp" || o.tipo === "stop" || o.tipo === "flatten_manual" || o.tipo === "flatten_feed_morto"));
    const wins = closed.filter((o) => Number(o.pnl_usd ?? 0) > 0).length;
    return { pct: closed.length > 0 ? (wins / closed.length) * 100 : null, tps: wins, total: closed.length };
  }, [ordens, fakeIds]);

  const sumCapital = (list: Portfolio[]) => list.reduce((a, p) => a + Number(p.capital_usd), 0);
  const sumPnl = (list: Portfolio[]) => list.reduce((a, p) => a + Number(p.lucro_acumulado), 0);
  const capitalReal = useMemo(() => sumCapital(realItems), [realItems]);
  const capitalTestnet = useMemo(() => sumCapital(testnetItems), [testnetItems]);
  const capitalDryRun = useMemo(() => sumCapital(dryRunItems), [dryRunItems]);
  const capitalTotal = capitalReal + capitalTestnet + capitalDryRun;
  const pnlReal = useMemo(() => sumPnl(realItems), [realItems]);
  const pnlTestnet = useMemo(() => sumPnl(testnetItems), [testnetItems]);
  const pnlDryRun = useMemo(() => sumPnl(dryRunItems), [dryRunItems]);
  const pnlTotal = pnlReal + pnlTestnet + pnlDryRun;
  // Unrealized (mark-to-market) somado por bucket.
  const sumUnr = (ids: Set<string>) => Object.entries(unrealizedByPortfolio)
    .filter(([id]) => ids.has(id))
    .reduce((a, [, v]) => a + v.pnl, 0);
  const abertasFor = (ids: Set<string>) => Object.entries(unrealizedByPortfolio)
    .filter(([id]) => ids.has(id))
    .reduce((a, [, v]) => a + v.abertas, 0);
  const unrealReal = useMemo(() => sumUnr(realIds), [unrealizedByPortfolio, realIds]);
  const unrealTestnet = useMemo(() => sumUnr(testnetIds), [unrealizedByPortfolio, testnetIds]);
  const unrealDryRun = useMemo(() => sumUnr(dryRunIds), [unrealizedByPortfolio, dryRunIds]);
  const unrealFake = unrealTestnet + unrealDryRun;
  const abertasReal = useMemo(() => abertasFor(realIds), [unrealizedByPortfolio, realIds]);
  const abertasFake = useMemo(() => abertasFor(testnetIds) + abertasFor(dryRunIds), [unrealizedByPortfolio, testnetIds, dryRunIds]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const dayPnlFor = (ids: Set<string>) =>
    ordens.filter((o) => ids.has(o.portfolio_id) && o.created_at.slice(0, 10) === todayIso && o.pnl_usd != null)
      .reduce((a, o) => a + Number(o.pnl_usd), 0);
  const dayPnlReal = useMemo(() => dayPnlFor(realIds), [ordens, todayIso, realIds]);
  const dayPnlTestnet = useMemo(() => dayPnlFor(testnetIds), [ordens, todayIso, testnetIds]);
  const dayPnlDryRun = useMemo(() => dayPnlFor(dryRunIds), [ordens, todayIso, dryRunIds]);

  const sparkPoints = useMemo(() => {
    const rev = [...ordens].filter((o) => o.pnl_usd != null && realIds.has(o.portfolio_id)).reverse();
    let acc = 0;
    const pts = rev.map((o) => { acc += Number(o.pnl_usd); return acc; });
    return pts.slice(-30);
  }, [ordens, realIds]);

  const ordensReal = useMemo(() => ordens.filter((o) => realIds.has(o.portfolio_id)), [ordens, realIds]);

  // Estatísticas de fechamento (só dinheiro real).
  const closedStatsReal = useMemo(() => {
    const closed = ordensReal.filter((o) => o.pnl_usd != null && (o.tipo === "tp" || o.tipo === "stop"));
    const wins = closed.filter((o) => Number(o.pnl_usd) > 0);
    const losses = closed.filter((o) => Number(o.pnl_usd) < 0);
    return {
      total: closed.length,
      wins: wins.length,
      losses: losses.length,
      grossWin: wins.reduce((a, o) => a + Number(o.pnl_usd), 0),
      grossLoss: losses.reduce((a, o) => a + Number(o.pnl_usd), 0),
      winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    };
  }, [ordensReal]);

  // Atividade de hoje (todos os portfólios: real + testnet + dry_run)
  const activityToday = useMemo(() => {
    const today = ordens.filter((o) => o.created_at.slice(0, 10) === todayIso);
    return {
      aberturas: today.filter((o) => o.tipo === "base" || o.tipo === "so" || o.tipo === "safety").length,
      tps: today.filter((o) => o.tipo === "tp").length,
      stops: today.filter((o) => o.tipo === "stop").length,
      total: today.length,
    };
  }, [ordens, todayIso]);





  const utilBanners = useMemo(() => {
    const sub: { p: Portfolio; pct: number }[] = [];
    const sobre: { p: Portfolio; pct: number }[] = [];
    for (const p of items) {
      const list = cfgs[p.id];
      if (!list || list.length === 0) continue;
      const pior = piorCasoMargemPortfolio(p, list as any, estrategias as any);
      const pct = (pior / Math.max(1, Number(p.capital_usd))) * 100;
      if (pct < 40) sub.push({ p, pct });
      else if (pct > 85) sobre.push({ p, pct });
    }
    return { sub, sobre };
  }, [items, cfgs, estrategias]);

  return (
    <div className="space-y-5">
      {/* HERO — dinheiro real. Se ainda não há portfólio real, mostra estado vazio
          elegante contando a história ("aguardando ativação · testnet em validação") */}
      <section
        className={`rounded-[14px] border p-5 transition-colors ${
          realItems.length === 0
            ? "border-dashed border-[color:var(--border)] bg-[color:var(--card)]/60"
            : pnlReal > 0
            ? "border-[color:var(--profit)]/40 bg-[color:var(--profit)]/5"
            : pnlReal < 0
            ? "border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5"
            : "border-[color:var(--border)] bg-[color:var(--card)]"
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center">
              lucro / prejuízo — dinheiro real
              <InfoTip slug="pnl" text="Resultado já fechado das operações em mainnet. Verde = ganhamos, vermelho = perdemos. Posições abertas só entram aqui quando fecharem." />
            </div>
            {realItems.length === 0 ? (
              <>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="font-mono text-[40px] font-medium leading-none text-[color:var(--fg-muted)]">—</span>
                  <span className="text-[11px] text-[color:var(--fg-secondary)]">aguardando ativação · testnet em validação</span>
                </div>
                <div className="mt-2 text-[11px] text-[color:var(--fg-muted)]">
                  Nenhuma operação em mainnet ainda. Fase 4 (portão pré-mainnet) roda em testnet — quando aprovado, o mainnet liga e este card sai do zero.
                </div>
              </>
            ) : (
              <>
                <div className="mt-1 flex items-baseline gap-3">
                  <CountUpNumber
                    value={pnlReal}
                      format={(v) => formatUsd(v)}
                    className={`font-mono text-[40px] font-medium leading-none ${pnlColor(pnlReal)}`}
                  />
                  <span className={`font-mono text-xs ${pnlColor(pnlReal)}`}>{pnlReal >= 0 ? "▲" : "▼"} ganho acumulado</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[color:var(--fg-muted)]">
                  <span className="flex items-center">
                    capital investido {formatUsd(capitalReal)}
                    <InfoTip slug="equity" text="Total apostado em dinheiro real (mainnet). Testnet e simulação não entram aqui." />
                  </span>
                  <span>·</span>
                  <span className={pnlColor(dayPnlReal)}>hoje {formatUsd(dayPnlReal)}</span>
                  <span>·</span>
                  <span>equity {formatUsd(capitalReal + pnlReal + unrealReal)}</span>
                </div>
                {/* Realizado × Não-realizado (real) */}
                <div className="mt-3 grid grid-cols-3 gap-3 rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40 p-3">
                  <div>
                    <div className="caps text-[9px] text-[color:var(--fg-muted)] flex items-center gap-1">realizado <InfoTip text="Posições já fechadas — dinheiro no bolso." /></div>
                    <div className={`mono mt-0.5 text-[15px] font-medium ${pnlColor(pnlReal)}`}>{formatUsd(pnlReal)}</div>
                  </div>
                  <div>
                    <div className="caps text-[9px] text-[color:var(--fg-muted)] flex items-center gap-1">não-realizado <InfoTip text="Mark-to-market das posições AINDA ABERTAS ao preço atual. Pode ser negativo!" /></div>
                    <div className={`mono mt-0.5 text-[15px] font-medium ${pnlColor(unrealReal)}`}>{formatUsd(unrealReal)}</div>
                    <div className="text-[9px] text-[color:var(--fg-muted)]">{abertasReal} aberta(s)</div>
                  </div>
                  <div>
                    <div className="caps text-[9px] text-[color:var(--fg-muted)]">total (mtm)</div>
                    <div className={`mono mt-0.5 text-[15px] font-medium ${pnlColor(pnlReal + unrealReal)}`}>{formatUsd(pnlReal + unrealReal)}</div>
                  </div>
                </div>
                {unrealReal < 0 && Math.abs(unrealReal) > Math.max(0, pnlReal) && abertasReal > 0 && (
                  <div className="mt-2 flex items-start gap-2 rounded-md border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 px-2.5 py-1.5 text-[11px] text-[color:var(--loss)]">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span>ATENÇÃO: lucro no papel — posições abertas somam {formatUsd(unrealReal)}, maior que o realizado ({formatUsd(pnlReal)}).</span>
                  </div>
                )}
              </>
            )}
          </div>
          <div className="hidden sm:block">
            {realItems.length > 0 && sparkPoints.length >= 2 && (
              <Sparkline data={sparkPoints} width={160} height={44} />
            )}
          </div>
        </div>

        {/* Compra/venda fechadas — real (só quando há real ativo) */}
        {realItems.length > 0 && (
          <div className="mt-4 grid gap-2 rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/35 p-3 sm:grid-cols-4">
            <div>
              <div className="caps text-[9px] text-[color:var(--fg-muted)]">operações fechadas</div>
              <div className="mono mt-0.5 text-[17px] font-medium">{closedStatsReal.total}</div>
            </div>
            <div>
              <div className="caps text-[9px] text-[color:var(--fg-muted)]">ganhas</div>
              <div className="mono mt-0.5 text-[17px] font-medium text-[color:var(--profit)]">
                {closedStatsReal.wins} <span className="text-[10px] text-[color:var(--fg-muted)]">+{formatUsd(closedStatsReal.grossWin)}</span>
              </div>
            </div>
            <div>
              <div className="caps text-[9px] text-[color:var(--fg-muted)]">perdidas</div>
              <div className="mono mt-0.5 text-[17px] font-medium text-[color:var(--loss)]">
                {closedStatsReal.losses} <span className="text-[10px] text-[color:var(--fg-muted)]">{formatUsd(closedStatsReal.grossLoss)}</span>
              </div>
            </div>
            <div>
              <div className="caps text-[9px] text-[color:var(--fg-muted)]">taxa de acerto</div>
              <div className="mono mt-0.5 text-[17px] font-medium">
                {closedStatsReal.total ? `${closedStatsReal.winRate.toFixed(0)}%` : "—"}
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
          <EnginePulse lastTickAt={lastTickAt} />
          <div className="flex items-center gap-3 font-mono text-[11px] text-[color:var(--fg-muted)]">
            <span className="caps text-[9px]">hoje</span>
            <span><span className="text-[color:var(--fg-secondary)]">{activityToday.aberturas}</span> aberturas</span>
            <span>·</span>
            <span className="text-[color:var(--profit)]">{activityToday.tps} {activityToday.tps === 1 ? "TP" : "TPs"}</span>
            <span>·</span>
            <span className="text-[color:var(--loss)]">{activityToday.stops} stops</span>
            <InfoTip text="Contagem de todas as ordens executadas hoje (real + testnet + simulação). Atualiza em tempo real." />
          </div>
        </div>

      </section>

      {/* HERO fake — resumo secundário, visualmente hierarquizado abaixo do REAL.
          Mostra breakdown testnet vs simulação em colunas compactas (deslocado do hero real). */}

      {fakeItems.length > 0 && (
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center gap-1.5">
                lucro / prejuízo — dinheiro fake (testnet + simulação)
                <InfoTip text="Resultado vivo dos portfólios em testnet e simulação: fechado + mark-to-market das posições abertas. Serve para validar estratégia antes de arriscar dinheiro real." />
              </div>
              <div className="mt-1 flex items-baseline gap-3">
                <CountUpNumber
                  value={pnlTestnet + pnlDryRun + unrealFake}
                    format={(v) => formatUsd(v)}
                  className={`font-mono text-[32px] font-medium leading-none ${pnlColor(pnlTestnet + pnlDryRun + unrealFake)}`}
                />
                <span className={`font-mono text-xs ${pnlColor(pnlTestnet + pnlDryRun + unrealFake)}`}>
                  {(pnlTestnet + pnlDryRun + unrealFake) >= 0 ? "▲" : "▼"} resultado vivo fake
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[color:var(--fg-muted)]">
                <span>capital simulado {formatUsd(capitalTestnet + capitalDryRun)}</span>
                <span>·</span>
                <span className={pnlColor(pnlTestnet + pnlDryRun)}>fechado {formatUsd(pnlTestnet + pnlDryRun)}</span>
                <span>·</span>
                <span className={pnlColor(unrealFake)}>aberto {formatUsd(unrealFake)}</span>
                <span>·</span>
                <span className={pnlColor(dayPnlTestnet + dayPnlDryRun)}>
                  hoje {formatUsd(dayPnlTestnet + dayPnlDryRun)}
                </span>
                <span>·</span>
                <span>equity {formatUsd(capitalTestnet + capitalDryRun + pnlTestnet + pnlDryRun + unrealFake)}</span>
                <span>·</span>
                <span>{abertasFake} aberta(s)</span>
                <span>·</span>
                <span>{fakeItems.length} portfólio(s)</span>
            </div>
            {hitRateFake.pct != null && hitRateFake.total >= 10 && (() => {
              const pct = hitRateFake.pct;
              const color = pct >= 51
                ? "var(--profit)"
                : pct >= 50
                  ? "var(--warning, #eab308)"
                  : "var(--loss)";
              return (
                <div
                  className="shrink-0 flex flex-col items-center justify-center rounded-lg border px-2.5 py-1.5 text-center min-w-[76px]"
                  style={{ borderColor: `color-mix(in oklab, ${color} 45%, transparent)`, background: `color-mix(in oklab, ${color} 10%, transparent)` }}
                >
                  <div className="font-mono text-[18px] font-semibold leading-none tracking-tight" style={{ color }}>
                    {pct.toFixed(0)}%
                  </div>
                  <div className="caps text-[8px] text-[color:var(--fg-secondary)] mt-0.5 leading-none">
                    assertividade
                  </div>
                  <div className="font-mono text-[9px] text-[color:var(--fg-muted)] mt-0.5 leading-none">
                    {hitRateFake.tps}/{hitRateFake.total}
                  </div>
                  <div className="mt-0.5 leading-none">
                    <InfoTip text="TPs ÷ (TPs + stops) das últimas ordens fechadas em testnet + simulação. Só aparece com ≥10 operações — evita mostrar '100% · 1/1' como propaganda." />
                  </div>
                </div>
              );
            })()}
            {hitRateFake.pct != null && hitRateFake.total < 10 && hitRateFake.total > 0 && (
              <div className="shrink-0 flex flex-col items-center justify-center rounded-lg border border-dashed border-[color:var(--hairline)] px-2.5 py-1.5 text-center min-w-[76px]">
                <div className="font-mono text-[13px] font-medium leading-none text-[color:var(--fg-muted)]">
                  {hitRateFake.total}/10
                </div>
                <div className="caps text-[8px] text-[color:var(--fg-secondary)] mt-0.5 leading-none">
                  coletando
                </div>
                <div className="font-mono text-[9px] text-[color:var(--fg-muted)] mt-0.5 leading-none">
                  {hitRateFake.total === 1 ? "1 op" : `${hitRateFake.total} ops`}
                </div>
                <div className="mt-0.5 leading-none">
                  <InfoTip text="Assertividade só é confiável com amostra ≥ 10. Antes disso mostramos o contador para evitar leitura enganosa." />
                </div>
              </div>
            )}
          </div>
          </div>

          {/* Breakdown testnet × simulação — hierarquia secundária, dentro do card fake */}
          <div className="mt-4 grid gap-3 border-t border-[color:var(--hairline)] pt-4 sm:grid-cols-2">
            <MoneyColumn
              title="testnet"
              subtitle="dinheiro fake na exchange"
              count={testnetItems.length}
              capital={capitalTestnet}
              pnl={pnlTestnet}
              unrealized={unrealTestnet}
              today={dayPnlTestnet}
              mode="testnet"
            />
            <MoneyColumn
              title="simulação local"
              subtitle="fake sem enviar ordem"
              count={dryRunItems.length}
              capital={capitalDryRun}
              pnl={pnlDryRun}
              unrealized={unrealDryRun}
              today={dayPnlDryRun}
              mode="dry_run"
            />
          </div>
        </section>
      )}


      {(realItems.length > 0 || fakeItems.length > 0) && (
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
          <div className="flex items-center justify-between mb-1">
            <div className="caps text-[11px] flex items-center gap-1.5">
              pnl diário {realItems.length === 0 && <FakeChip modo="testnet" />}
              <InfoTip text="PnL fechado por dia. Cor: verde = lucro, vermelho = prejuízo. Intensidade = magnitude no período." />
            </div>
            <ResetAllButton portfoliosAtivos={items.length} />
          </div>
          <PnlCalendarMini ordens={realItems.length > 0 ? ordensReal : ordens} days={14} />
        </section>
      )}

      {(utilBanners.sub.length > 0 || utilBanners.sobre.length > 0) && (
        <div className="space-y-2">
          {utilBanners.sub.length > 0 && (
            <div className="rounded-[10px] border border-[color:var(--info)]/40 bg-[color:var(--info)]/5 p-3 text-[11px] text-[color:var(--info)] flex items-start gap-2">
              <TrendingUp size={13} className="mt-0.5 shrink-0" />
              <div>
                {utilBanners.sub.length === 1
                  ? <>Portfólio <b>{utilBanners.sub[0].p.nome}</b> está sub-utilizado ({utilBanners.sub[0].pct.toFixed(0)}% do orçamento em pior caso).</>
                  : <>{utilBanners.sub.length} portfólios sub-utilizados: {utilBanners.sub.map((s) => s.p.nome).join(", ")}.</>
                } Sua banca comporta mais moedas — mais ciclos/mês com o mesmo risco relativo.
                <Link to="/estrategias" className="underline ml-1">Abrir otimizador</Link>.
              </div>
            </div>
          )}
          {utilBanners.sobre.length > 0 && (
            <div className="rounded-[10px] border border-[color:var(--accent-gold)]/50 bg-[color:var(--accent-gold-soft)] p-3 text-[11px] text-[color:var(--accent-gold)] flex items-start gap-2">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <div>
                {utilBanners.sobre.length === 1
                  ? <>Portfólio <b>{utilBanners.sobre[0].p.nome}</b> acima do recomendado ({utilBanners.sobre[0].pct.toFixed(0)}% no pior caso).</>
                  : <>{utilBanners.sobre.length} portfólios acima do recomendado: {utilBanners.sobre.map((s) => s.p.nome).join(", ")}.</>
                } Num crash, as últimas camadas podem falhar por falta de saldo. Reduza moedas ou camadas.
              </div>
            </div>
          )}
        </div>
      )}


      <div className="flex items-end justify-between">
        <h2 className="caps text-[12px]">portfólios</h2>
        <div className="flex items-center gap-3">
          <ResetAllButton portfoliosAtivos={items.length} />
          <Link to="/new" className="flex items-center gap-1 text-[11px] text-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold-hover)]">
            <Plus size={13} /> novo
          </Link>
        </div>
      </div>

      {loading && (
        <div className="grid gap-3">
          {[1,2].map((i) => <div key={i} className="h-28 rounded-[14px] shimmer" />)}
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="rounded-[14px] border border-dashed border-[color:var(--border)] bg-[color:var(--card)]/50 p-10 text-center">
          <p className="text-sm text-[color:var(--foreground)]">Nenhum portfólio ainda.</p>
          <p className="mt-1.5 text-[12px]" style={{ color: "#8A8F9E" }}>
            Crie o primeiro em modo simulado — leva 2 minutos e não usa dinheiro real.
          </p>
          <Link to="/new" className="mt-4 inline-flex items-center gap-1 rounded-[10px] bg-[color:var(--accent-gold)] px-4 py-2 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)]">
            <Plus size={16} /> Criar portfólio
          </Link>
        </div>
      )}

      {realItems.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="caps text-[10px] text-[color:var(--loss)]">dinheiro real · {formatUsd(capitalReal)} capital · {formatUsd(pnlReal + unrealReal)} resultado vivo</div>
            <div className="h-px flex-1 bg-[color:var(--loss)]/30" />
          </div>
          <div className="grid gap-3">
            {realItems.map((p, i) => <PortfolioCard key={p.id} p={p} index={i} coins={cfgs[p.id]} unrealized={unrealizedByPortfolio[p.id]?.pnl ?? 0} abertas={unrealizedByPortfolio[p.id]?.abertas ?? 0} />)}
          </div>
        </div>
      )}

      {fakeItems.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="caps text-[10px] text-[color:var(--fg-muted)] flex items-center gap-1.5">teste e fake · {formatUsd(capitalTestnet + capitalDryRun)} capital · {formatUsd(pnlTestnet + pnlDryRun + unrealFake)} resultado vivo <FakeChip modo="testnet" /></div>
            <div className="h-px flex-1 bg-[color:var(--hairline)]" />
          </div>
          <div className="grid gap-3">
            {fakeItems.map((p, i) => <PortfolioCard key={p.id} p={p} index={i + realItems.length} coins={cfgs[p.id]} unrealized={unrealizedByPortfolio[p.id]?.pnl ?? 0} abertas={unrealizedByPortfolio[p.id]?.abertas ?? 0} />)}
          </div>
        </div>
      )}
    </div>
  );
}

function MoneyColumn({
  title,
  subtitle,
  count,
  capital,
  pnl,
  unrealized,
  today,
  mode,
}: {
  title: string;
  subtitle: string;
  count: number;
  capital: number;
  pnl: number;
  unrealized: number;
  today: number;
  mode: "mainnet" | "testnet" | "dry_run";
}) {
  const live = pnl + unrealized;
  const equity = capital + live;

  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/35 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="caps text-[10px] text-[color:var(--fg-secondary)]">{title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[color:var(--fg-muted)]">
            <span>{subtitle}</span>
            <FakeChip modo={mode} />
          </div>
        </div>
        <div className="inline-flex items-center gap-1 rounded-sm border border-[color:var(--hairline)] px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--fg-secondary)]">
          <Wallet size={11} /> {count}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <div className="caps text-[9px] text-[color:var(--fg-muted)]">capital</div>
          <div className="mono mt-0.5 text-[17px] font-medium text-[color:var(--foreground)]">{formatUsd(capital)}</div>
        </div>
        <div>
          <div className="caps text-[9px] text-[color:var(--fg-muted)]">resultado vivo</div>
          <div className={`mono mt-0.5 text-[17px] font-medium ${pnlColor(live)}`}>{formatUsd(live)}</div>
          <div className="mono mt-1 text-[9px] text-[color:var(--fg-muted)]">
            fechado {formatUsd(pnl)} · aberto {formatUsd(unrealized)}
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[color:var(--hairline)] pt-2 font-mono text-[10px]">
        <span className="text-[color:var(--fg-muted)]">equity {formatUsd(equity)}</span>
        <span className={pnlColor(today)}>hoje {formatUsd(today)}</span>
      </div>
    </div>
  );
}

function PortfolioCard({ p, index, coins, unrealized = 0, abertas = 0 }: { p: Portfolio; index: number; coins?: any[]; unrealized?: number; abertas?: number }) {
  const cascade = useCascade(index);
  const modo = MODOS_META.find((m) => m.key === p.modo);
  const status = p.parado ? "STOPPED" : (p.pausado_ate && new Date(p.pausado_ate) > new Date()) ? "PAUSED" : p.ativo ? "RUNNING" : "OFF";

  const capital = Number(p.capital_usd);
  const realized = Number(p.lucro_acumulado || 0);
  const openPnl = Number(unrealized || 0);
  const livePnl = realized + openPnl;
  const equityNow = capital + livePnl;
  const cut = Number(p.equity_guard_cut_loss_usd ?? capital * 0.7);
  const meta = Number(p.profit_guard_transfer_at_usd ?? capital * 1.3);
  const pos = Math.max(0, Math.min(1, (equityNow - cut) / Math.max(1, meta - cut)));
  const pctRange = ((equityNow - cut) / Math.max(1, meta - cut)) * 100;
  const atFloor = equityNow <= cut;
  const atCeiling = equityNow >= meta;

  const symbols = (coins ?? []).map((c) => String(c.symbol).replace(/USDT$/, "").replace(/^1000/, "1000·"));

  return (
    <Link
      to="/portfolio/$id" params={{ id: p.id }}
      style={cascade.style}
      className={`${cascade.className} block rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5 transition hover:border-[color:var(--border-strong)]`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="caps text-[13px] truncate">{p.nome}</h3>
            <StatusBadge status={status} modo={p.execucao_modo} />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[color:var(--fg-secondary)]">
            <span className="rounded-full bg-[color:var(--accent-gold-soft)] px-2 py-0.5 text-[10px] text-[color:var(--accent-gold)]">{modo?.label ?? p.modo}</span>
            <span className="mono">capital ${capital.toLocaleString("en-US")}</span>
            {Number(p.perda_dia) > 0 && (
              <span className="mono text-[color:var(--loss)]">−${Number(p.perda_dia).toFixed(2)} hoje</span>
            )}
          </div>
          {symbols.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {symbols.map((s) => (
                <span
                  key={s}
                  className="inline-flex items-center rounded-sm border border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/50 px-1.5 py-0.5 mono text-[9px] text-[color:var(--fg-secondary)]"
                >
                  {s}
                </span>
              ))}
            </div>
          )}
        </div>
        <ChevronRight className="mt-1 shrink-0 text-[color:var(--fg-muted)]" size={16} />
      </div>

      <div className="mt-4 flex items-end justify-between gap-4">
        <div>
          <div className="caps text-[10px] text-[color:var(--fg-secondary)]">resultado vivo</div>
          <div className={`mono mt-0.5 text-2xl font-medium flex items-baseline gap-2 ${pnlColor(livePnl)}`}>
            <span className="flex items-baseline">
              {formatUsd(livePnl)}
              <FakeChip modo={p.execucao_modo} className="self-center" />
            </span>
            {capital > 0 && (
              <span className={`mono text-[13px] ${pnlColor(livePnl)}`}>
                {livePnl > 0 ? "+" : livePnl < 0 ? "−" : ""}
                {Math.abs((livePnl / capital) * 100).toFixed(2)}%
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 mono text-[10px] text-[color:var(--fg-muted)]">
            <span className={pnlColor(realized)}>fechado {formatUsd(realized)}</span>
            <span>·</span>
            <span className={pnlColor(openPnl)}>aberto {formatUsd(openPnl)}{abertas > 0 ? ` · ${abertas} ${abertas === 1 ? "posição" : "posições"}` : ""}</span>
          </div>
        </div>
      </div>

      {/* Equity range bar */}
      <div className="mt-4">
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="flex items-center gap-1">
            <span className="caps text-[10px] text-[color:var(--fg-secondary)]">medidor cut loss ↔ meta</span>
            <InfoTip text="Onde seu equity (realizado + posições abertas) está entre a perda máxima (esquerda) e a meta de saque (direita). A seta mostra o delta vs capital inicial em tempo real." />
          </div>
          <div className="flex items-center gap-2">
            {(() => {
              const deltaPct = ((equityNow - capital) / Math.max(1, capital)) * 100;
              const up = deltaPct >= 0;
              return (
                <span
                  className={`mono text-[11px] font-semibold inline-flex items-center gap-0.5 ${up ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}`}
                  title={`Delta vs capital inicial (${formatUsd(capital)})`}
                >
                  <span aria-hidden>{up ? "▲" : "▼"}</span>
                  {up ? "+" : ""}{deltaPct.toFixed(2)}%
                </span>
              );
            })()}
            <span className={`mono text-[10px] ${atFloor ? "text-[color:var(--loss)]" : atCeiling ? "text-[color:var(--profit)]" : "text-[color:var(--fg-secondary)]"}`}>
              {formatUsd(equityNow)} · {pctRange.toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="relative h-[6px] rounded-full bg-[color:var(--surface-muted)]">
          {/* fill from center to current position */}
          <div
            className="absolute inset-y-0 rounded-full"
            style={{
              left: `${Math.min(50, pos * 100)}%`,
              width: `${Math.abs(pos * 100 - 50)}%`,
              background: pos >= 0.5 ? "var(--profit)" : "var(--loss)",
              opacity: 0.55,
            }}
          />
          {/* center reference tick */}
          <div className="absolute inset-y-0 left-1/2 w-px bg-[color:var(--hairline)]" />
          <div className="absolute inset-y-0 left-0 w-px bg-[color:var(--loss)]" />
          <div className="absolute inset-y-0 right-0 w-px bg-[color:var(--accent-gold)]" />
          {/* marker centered on position */}
          <div
            className="absolute -top-1 h-3 w-[3px] rounded-sm bg-[color:var(--foreground)] shadow"
            style={{ left: `${pos * 100}%`, transform: "translateX(-50%)", transition: "left 300ms ease-out" }}
          />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[color:var(--fg-muted)]">
          <span>cut ${cut.toFixed(0)}</span>
          <span className="text-[color:var(--fg-secondary)]">capital ${capital.toFixed(0)}</span>
          <span>meta ${meta.toFixed(0)}</span>
        </div>
      </div>
    </Link>
  );
}

function StatusBadge({ status, modo }: { status: string; modo?: string | null }) {
  const map: Record<string, string> = {
    RUNNING: "border-[color:var(--profit)]/40 text-[color:var(--profit)]",
    STOPPED: "border-[color:var(--loss)]/40 text-[color:var(--loss)]",
    PAUSED:  "border-[color:var(--accent-gold)]/40 text-[color:var(--accent-gold)]",
    OFF:     "border-[color:var(--border)] text-[color:var(--fg-secondary)]",
  };
  return (
    <div className="flex items-center gap-1.5">
      <span className={`rounded-sm border px-1.5 py-0.5 caps text-[9px] ${map[status]}`}>{status.toLowerCase()}</span>
      <ExecBadge modo={modo} />
    </div>
  );
}
