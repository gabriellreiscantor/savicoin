import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { callEdge } from "@/lib/edge";
import { formatUsd, pnlColor, MODOS_META } from "@/lib/modos";
import { toast } from "sonner";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";
import { ChevronLeft, Play, XSquare, History, AlertTriangle } from "lucide-react";

export const Route = createFileRoute("/_authenticated/portfolio/$id")({
  ssr: false,
  component: PortfolioPage,
});

type Portfolio = any;
type Moeda = any;
type Ordem = { id: string; symbol: string; tipo: string; pnl_usd: number | null; preco: number | null; qtd: number | null; created_at: string; dry_run: boolean; lado: string | null };

function PortfolioPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [p, setP] = useState<Portfolio | null>(null);
  const [moedas, setMoedas] = useState<Moeda[]>([]);
  const [ordens, setOrdens] = useState<Ordem[]>([]);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [confirmClose, setConfirmClose] = useState<0 | 1 | 2>(0);

  async function load() {
    const [{ data: pd }, { data: md }, { data: od }] = await Promise.all([
      supabase.from("portfolios").select("*").eq("id", id).maybeSingle(),
      supabase.from("moedas_estado").select("*").eq("portfolio_id", id).order("symbol"),
      supabase.from("ordens_log").select("*").eq("portfolio_id", id).order("created_at", { ascending: false }).limit(50),
    ]);
    setP(pd); setMoedas(md ?? []); setOrdens((od ?? []) as any);
  }

  useEffect(() => {
    load();
    const ch = supabase.channel(`p-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "portfolios", filter: `id=eq.${id}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "moedas_estado", filter: `portfolio_id=eq.${id}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "ordens_log", filter: `portfolio_id=eq.${id}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // live prices for open cycles
  useEffect(() => {
    const symbols = moedas.filter((m) => m.ciclo_ativo).map((m) => m.symbol);
    if (symbols.length === 0) return;
    async function tick() {
      const out: Record<string, number> = {};
      await Promise.all(symbols.map(async (s) => {
        try {
          const r = await fetch(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${s}`);
          const j = await r.json();
          const px = parseFloat(j?.result?.list?.[0]?.lastPrice);
          if (Number.isFinite(px)) out[s] = px;
        } catch { /* noop */ }
      }));
      setPrices((prev) => ({ ...prev, ...out }));
    }
    tick();
    const t = setInterval(tick, 8000);
    return () => clearInterval(t);
  }, [moedas]);

  const chartData = useMemo(() => {
    const rev = [...ordens].reverse();
    let acc = 0;
    return rev.map((o) => {
      acc += Number(o.pnl_usd ?? 0);
      return { t: new Date(o.created_at).toLocaleTimeString(), lucro: Number(acc.toFixed(2)) };
    });
  }, [ordens]);

  if (!p) return <div className="text-sm text-muted-foreground">Carregando...</div>;

  const modo = MODOS_META.find((m) => m.key === p.modo);
  const pausadoAte = p.pausado_ate && new Date(p.pausado_ate) > new Date() ? new Date(p.pausado_ate) : null;

  async function doCloseAll() {
    try {
      await callEdge("close-all", { portfolio_id: id });
      toast.success("Posições fechadas. Portfólio parado.");
      setConfirmClose(0);
    } catch (e: any) { toast.error(e.message); }
  }
  async function doRetomar() {
    try { await callEdge("comando", { action: "retomar_portfolio", portfolio_id: id }); toast.success("Portfólio retomado"); }
    catch (e: any) { toast.error(e.message); }
  }

  return (
    <div className="space-y-4">
      <button onClick={() => navigate({ to: "/dashboard" })} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft size={16} /> Dashboard
      </button>

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold">{p.nome}</h1>
            <div className="mt-1 flex flex-wrap gap-1 text-xs">
              <span className={`rounded px-1.5 py-0.5 font-bold ${p.dry_run ? "bg-[color:var(--warn)]/20 text-[color:var(--warn)]" : "bg-[color:var(--loss)]/20 text-[color:var(--loss)]"}`}>{p.dry_run ? "DRY RUN" : "LIVE"}</span>
              <span className={`rounded px-1.5 py-0.5 ${modo?.color} bg-muted`}>{modo?.label}</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">Capital ${Number(p.capital_usd).toLocaleString("en-US")}</span>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label="Lucro acumulado" value={formatUsd(p.lucro_acumulado)} tone={pnlColor(p.lucro_acumulado)} />
          <Stat label="Perda do dia" value={"-$" + Number(p.perda_dia).toFixed(2)} tone={Number(p.perda_dia) > 0 ? "text-[color:var(--loss)]" : "text-muted-foreground"} />
        </div>

        {pausadoAte && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-[color:var(--warn)]/40 bg-[color:var(--warn)]/10 p-2 text-xs text-[color:var(--warn)]">
            <AlertTriangle size={14} /> Pausado até {pausadoAte.toLocaleString()}
          </div>
        )}

        <div className="mt-4 flex gap-2">
          {p.parado ? (
            <button onClick={doRetomar} className="flex flex-1 items-center justify-center gap-1 rounded-md bg-primary py-2.5 text-sm font-semibold text-primary-foreground">
              <Play size={14} /> Retomar
            </button>
          ) : (
            <button onClick={() => setConfirmClose(1)} className="flex flex-1 items-center justify-center gap-1 rounded-md bg-[color:var(--loss)] py-2.5 text-sm font-bold text-white">
              <XSquare size={14} /> CLOSE ALL & STOP
            </button>
          )}
          <Link to="/history/$id" params={{ id }} className="flex items-center justify-center rounded-md border border-border bg-card px-4 text-sm text-muted-foreground hover:text-foreground">
            <History size={16} />
          </Link>
        </div>
      </div>

      {chartData.length > 1 && (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">Lucro acumulado</div>
          <div style={{ width: "100%", height: 180 }}>
            <ResponsiveContainer>
              <LineChart data={chartData}>
                <CartesianGrid stroke="#30363d" strokeDasharray="3 3" />
                <XAxis dataKey="t" stroke="#8b949e" fontSize={10} hide />
                <YAxis stroke="#8b949e" fontSize={10} />
                <Tooltip contentStyle={{ background: "#161b22", border: "1px solid #30363d", fontSize: 12 }} />
                <Line type="monotone" dataKey="lucro" stroke="#3fb950" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Moedas ({moedas.length})</h2>
        {moedas.map((m) => (
          <MoedaCard key={m.id} m={m} portfolioId={id} livePrice={prices[m.symbol]} />
        ))}
      </div>

      {confirmClose > 0 && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4" onClick={() => setConfirmClose(0)}>
          <div className="w-full max-w-sm rounded-xl border border-[color:var(--loss)] bg-card p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-[color:var(--loss)]">Fechar tudo e parar</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Isso fecha todas as posições abertas deste portfólio e marca <span className="font-semibold text-foreground">parado</span>. Nenhum ciclo novo abrirá até você retomar.
            </p>
            {confirmClose === 1 ? (
              <button onClick={() => setConfirmClose(2)} className="mt-4 w-full rounded-md bg-[color:var(--loss)] py-2 text-sm font-bold text-white">Confirmar (1/2)</button>
            ) : (
              <button onClick={doCloseAll} className="mt-4 w-full rounded-md bg-[color:var(--loss)] py-2 text-sm font-bold text-white">CONFIRMAR AGORA (2/2)</button>
            )}
            <button onClick={() => setConfirmClose(0)} className="mt-2 w-full py-1 text-xs text-muted-foreground">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-lg border border-border bg-background/50 p-3">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`mt-1 tabular font-mono text-lg font-bold ${tone}`}>{value}</div>
    </div>
  );
}

function MoedaCard({ m, portfolioId, livePrice }: { m: any; portfolioId: string; livePrice?: number }) {
  const [busy, setBusy] = useState(false);
  async function toggle(field: "toggle_first_order" | "toggle_next_order", value: boolean) {
    setBusy(true);
    try { await callEdge("comando", { action: field, portfolio_id: portfolioId, symbol: m.symbol, value }); }
    catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  async function closeCoin() {
    if (!confirm(`Fechar posição de ${m.symbol} e parar first_order?`)) return;
    setBusy(true);
    try { await callEdge("close-coin", { portfolio_id: portfolioId, symbol: m.symbol }); toast.success("Fechada"); }
    catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  async function restart() {
    setBusy(true);
    try { await callEdge("comando", { action: "restart_moeda", portfolio_id: portfolioId, symbol: m.symbol }); }
    catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }

  const price = livePrice ?? Number(m.preco_medio);
  let pnlPct: number | null = null;
  let pnlUsd: number | null = null;
  if (m.ciclo_ativo && m.preco_medio && livePrice != null) {
    const isShort = m.lado === "short";
    pnlPct = isShort
      ? ((Number(m.preco_medio) - livePrice) / Number(m.preco_medio)) * 100
      : ((livePrice - Number(m.preco_medio)) / Number(m.preco_medio)) * 100;
    pnlUsd = (pnlPct / 100) * Number(m.preco_medio) * Number(m.qtd_total);
  }

  const maxSo = Array.isArray(m.grade) ? m.grade.length : 6;

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold">{m.symbol}</span>
            {m.pausada && <span className="rounded bg-[color:var(--warn)]/20 px-1.5 py-0.5 text-[10px] font-bold text-[color:var(--warn)]">PAUSED</span>}
            {m.ciclo_ativo && <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${m.lado === "short" ? "bg-[color:var(--loss)]/20 text-[color:var(--loss)]" : "bg-primary/20 text-primary"}`}>{m.lado?.toUpperCase()}</span>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular font-mono">
            {m.ciclo_ativo && <>
              <span>Avg {Number(m.preco_medio).toFixed(4)}</span>
              <span>Px {price?.toFixed(4) ?? "—"}</span>
              <span>SO {m.so_usadas}/{maxSo}</span>
            </>}
            <span>TP {m.ciclos}</span>
            <span>SL {m.stops}</span>
          </div>
        </div>
        {pnlUsd != null && (
          <div className={`text-right tabular font-mono ${pnlColor(pnlUsd)}`}>
            <div className="text-sm font-bold">{formatUsd(pnlUsd)}</div>
            <div className="text-[10px]">{pnlPct!.toFixed(2)}%</div>
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px]">
        <span className="text-muted-foreground">Lucro moeda</span>
        <span className={`tabular font-mono ${pnlColor(m.lucro_moeda)}`}>{formatUsd(m.lucro_moeda)}</span>
      </div>

      {m.pausada ? (
        <div className="mt-3 space-y-2">
          <div className="rounded-md bg-[color:var(--warn)]/10 p-2 text-[11px] text-[color:var(--warn)]">{m.erro || "Pausada"}</div>
          <button onClick={restart} disabled={busy} className="w-full rounded-md bg-primary py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">Restart</button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Toggle label="First" value={m.first_order} onChange={(v) => toggle("toggle_first_order", v)} disabled={busy} />
          <Toggle label="Next" value={m.next_order} onChange={(v) => toggle("toggle_next_order", v)} disabled={busy} />
          {m.ciclo_ativo && (
            <button onClick={closeCoin} disabled={busy} className="ml-auto rounded-md border border-[color:var(--loss)]/40 px-2.5 py-1 text-[11px] font-semibold text-[color:var(--loss)] hover:bg-[color:var(--loss)]/10">
              Close & Stop
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Toggle({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button onClick={() => onChange(!value)} disabled={disabled}
      className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition ${value ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"} disabled:opacity-50`}>
      <span className={`h-1.5 w-1.5 rounded-full ${value ? "bg-primary" : "bg-muted-foreground"}`} />
      {label}
    </button>
  );
}
