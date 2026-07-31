import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor } from "@/lib/modos";
import { AlertTriangle, ChevronRight, Clock, TrendingDown, TrendingUp, Zap, Shield } from "lucide-react";

export const Route = createFileRoute("/_authenticated/incidentes")({
  ssr: false,
  component: IncidentesPage,
});

type Ordem = {
  id: string;
  portfolio_id: string;
  symbol: string;
  lado: string | null;
  tipo: string;
  preco: number | null;
  pnl_usd: number | null;
  created_at: string;
};
type Portfolio = { id: string; nome: string; execucao_modo?: string | null };

// Cuiabá / Mato Grosso é UTC-4 fixo (não usa horário de verão).
const CUIABA_OFFSET_H = -4;

function toCuiaba(iso: string): { hora: string; data: string; utc: string } {
  const d = new Date(iso);
  const cuiaba = new Date(d.getTime() + CUIABA_OFFSET_H * 3600 * 1000);
  const hh = String(cuiaba.getUTCHours()).padStart(2, "0");
  const mm = String(cuiaba.getUTCMinutes()).padStart(2, "0");
  const dd = String(cuiaba.getUTCDate()).padStart(2, "0");
  const mo = String(cuiaba.getUTCMonth() + 1).padStart(2, "0");
  const utcHh = String(d.getUTCHours()).padStart(2, "0");
  const utcMm = String(d.getUTCMinutes()).padStart(2, "0");
  return { hora: `${hh}:${mm}`, data: `${dd}/${mo}`, utc: `${utcHh}:${utcMm} UTC` };
}

// Agrupa stops que caíram dentro de uma janela de 60s no mesmo portfólio.
// A ideia é juntar "cascatas" — quando várias moedas estopam num mesmo minuto.
type Incidente = {
  key: string;
  portfolio_id: string;
  portfolio_nome: string;
  execucao_modo?: string | null;
  ts: string; // ISO do primeiro stop
  ordens: Ordem[];
  pnl_total: number;
  moedas: string[];
  long_pnl: number;
  short_pnl: number;
};

function agrupar(ordens: Ordem[], portsById: Record<string, Portfolio>): Incidente[] {
  const stops = ordens.filter((o) => o.tipo === "stop").sort((a, b) => a.created_at.localeCompare(b.created_at));
  const grupos: Incidente[] = [];
  for (const o of stops) {
    const t = new Date(o.created_at).getTime();
    const last = grupos[grupos.length - 1];
    if (last && last.portfolio_id === o.portfolio_id && t - new Date(last.ts).getTime() <= 60_000) {
      last.ordens.push(o);
    } else {
      const p = portsById[o.portfolio_id];
      grupos.push({
        key: `${o.portfolio_id}-${o.created_at}`,
        portfolio_id: o.portfolio_id,
        portfolio_nome: p?.nome ?? "(portfólio removido)",
        execucao_modo: p?.execucao_modo,
        ts: o.created_at,
        ordens: [o],
        pnl_total: 0,
        moedas: [],
        long_pnl: 0,
        short_pnl: 0,
      });
    }
  }
  for (const g of grupos) {
    g.pnl_total = g.ordens.reduce((s, o) => s + (Number(o.pnl_usd) || 0), 0);
    g.moedas = Array.from(new Set(g.ordens.map((o) => o.symbol.replace("USDT", ""))));
    g.long_pnl = g.ordens.filter((o) => o.lado === "long").reduce((s, o) => s + (Number(o.pnl_usd) || 0), 0);
    g.short_pnl = g.ordens.filter((o) => o.lado === "short").reduce((s, o) => s + (Number(o.pnl_usd) || 0), 0);
  }
  // Mais recente primeiro.
  return grupos.sort((a, b) => b.ts.localeCompare(a.ts));
}

function motivoIncidente(inc: Incidente): { titulo: string; explicacao: string; icon: "up" | "down" | "both" } {
  const nMoedas = inc.moedas.length;
  const shortMaisNegativo = inc.short_pnl < inc.long_pnl - 0.5;
  const longMaisNegativo = inc.long_pnl < inc.short_pnl - 0.5;
  if (nMoedas >= 3 && shortMaisNegativo) {
    return {
      titulo: "Pico de alta — cascata de shorts",
      explicacao: `Mercado disparou pra cima. ${nMoedas} moedas estoparam o short simultaneamente. O long ${inc.long_pnl >= 0 ? "ganhou" : "perdeu"} ${formatUsd(inc.long_pnl)}, o short apanhou ${formatUsd(inc.short_pnl)}.`,
      icon: "up",
    };
  }
  if (nMoedas >= 3 && longMaisNegativo) {
    return {
      titulo: "Queda em bloco — cascata de longs",
      explicacao: `Mercado despencou. ${nMoedas} moedas estoparam o long simultaneamente. O short ${inc.short_pnl >= 0 ? "ganhou" : "perdeu"} ${formatUsd(inc.short_pnl)}, o long apanhou ${formatUsd(inc.long_pnl)}.`,
      icon: "down",
    };
  }
  if (nMoedas >= 2) {
    return {
      titulo: "Volatilidade correlacionada",
      explicacao: `${nMoedas} moedas estoparam no mesmo minuto — movimento amplo tocou os dois lados.`,
      icon: "both",
    };
  }
  const lado = inc.ordens[0]?.lado ?? "?";
  return {
    titulo: `Stop isolado (${lado})`,
    explicacao: `Uma moeda estopou. Sem cascata correlacionada — pode ter sido reversão local.`,
    icon: lado === "short" ? "up" : "down",
  };
}

function IncidentesPage() {
  const [ordens, setOrdens] = useState<Ordem[]>([]);
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const [loading, setLoading] = useState(true);
  const [filtroPortfolio, setFiltroPortfolio] = useState<string>("todos");

  useEffect(() => {
    (async () => {
      // 30 dias de janela; stops são raros então cabe folgado.
      const desde = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
      const [{ data: od }, { data: pd }] = await Promise.all([
        supabase
          .from("ordens_log")
          .select("id, portfolio_id, symbol, lado, tipo, preco, pnl_usd, created_at")
          .eq("tipo", "stop")
          .gte("created_at", desde)
          .order("created_at", { ascending: false })
          .limit(1000),
        supabase.from("portfolios").select("id, nome, execucao_modo").eq("is_lab", false),
      ]);
      setOrdens((od ?? []) as Ordem[]);
      setPortfolios((pd ?? []) as Portfolio[]);
      setLoading(false);
    })();
  }, []);

  const portsById = useMemo(() => Object.fromEntries(portfolios.map((p) => [p.id, p])), [portfolios]);
  const incidentes = useMemo(() => agrupar(ordens, portsById), [ordens, portsById]);
  const filtrados = useMemo(
    () => (filtroPortfolio === "todos" ? incidentes : incidentes.filter((i) => i.portfolio_id === filtroPortfolio)),
    [incidentes, filtroPortfolio],
  );

  const resumo = useMemo(() => {
    const totalPnl = filtrados.reduce((s, i) => s + i.pnl_total, 0);
    const cascatas = filtrados.filter((i) => i.moedas.length >= 3).length;
    return { qtd: filtrados.length, totalPnl, cascatas };
  }, [filtrados]);

  return (
    <div className="pb-6">
      <div className="mb-5">
        <h1 className="font-display text-2xl text-[color:var(--foreground)]">Incidentes</h1>
        <p className="mt-1 text-xs text-[color:var(--fg-secondary)]">
          Cascatas de stops agrupadas por minuto. Cada linha é um evento — clique pra ver as moedas afetadas e entender o que o mercado fez.
        </p>
      </div>

      {/* Filtro */}
      {portfolios.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            onClick={() => setFiltroPortfolio("todos")}
            className={`rounded-full px-3 py-1 text-[11px] transition ${
              filtroPortfolio === "todos"
                ? "bg-[color:var(--accent-gold)]/15 text-[color:var(--accent-gold)] ring-1 ring-[color:var(--accent-gold)]/40"
                : "bg-[color:var(--card)] text-[color:var(--fg-secondary)] ring-1 ring-[color:var(--border)]"
            }`}
          >
            todos
          </button>
          {portfolios.map((p) => (
            <button
              key={p.id}
              onClick={() => setFiltroPortfolio(p.id)}
              className={`rounded-full px-3 py-1 text-[11px] transition ${
                filtroPortfolio === p.id
                  ? "bg-[color:var(--accent-gold)]/15 text-[color:var(--accent-gold)] ring-1 ring-[color:var(--accent-gold)]/40"
                  : "bg-[color:var(--card)] text-[color:var(--fg-secondary)] ring-1 ring-[color:var(--border)]"
              }`}
            >
              {p.nome}
            </button>
          ))}
        </div>
      )}

      {/* Resumo */}
      <div className="mb-4 grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-3">
          <div className="caps text-[9px] text-[color:var(--fg-secondary)]">eventos</div>
          <div className="mt-1 font-display text-lg text-[color:var(--foreground)]">{resumo.qtd}</div>
        </div>
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-3">
          <div className="caps text-[9px] text-[color:var(--fg-secondary)]">cascatas ≥3 moedas</div>
          <div className="mt-1 font-display text-lg text-[color:var(--loss)]">{resumo.cascatas}</div>
        </div>
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-3">
          <div className="caps text-[9px] text-[color:var(--fg-secondary)]">pnl total</div>
          <div className={`mt-1 font-display text-lg ${pnlColor(resumo.totalPnl)}`}>{formatUsd(resumo.totalPnl)}</div>
        </div>
      </div>

      {loading && (
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-6 text-center text-xs text-[color:var(--fg-secondary)]">
          carregando…
        </div>
      )}

      {!loading && filtrados.length === 0 && (
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-[color:var(--profit)]/10">
            <AlertTriangle size={18} className="text-[color:var(--profit)]" />
          </div>
          <p className="text-sm text-[color:var(--foreground)]">Nenhum incidente nos últimos 30 dias.</p>
          <p className="mt-1 text-xs text-[color:var(--fg-secondary)]">Nada estopou. Isso é bom.</p>
        </div>
      )}

      <div className="space-y-2">
        {filtrados.map((inc) => (
          <IncidenteCard key={inc.key} inc={inc} />
        ))}
      </div>

      <div className="mt-6 text-center">
        <Link to="/relatorios" className="text-xs text-[color:var(--fg-secondary)] underline underline-offset-2 hover:text-[color:var(--foreground)]">
          ← voltar pra Relatórios
        </Link>
      </div>
    </div>
  );
}

// Contexto rico carregado quando o card é aberto — ordens da janela ±30min,
// eventos_log em ±10min, snapshot da config do portfólio.
type Contexto = {
  ordensJanela: Ordem[];
  eventos: Array<{ id: string; nivel: string; mensagem: string; created_at: string }>;
  portfolioSnap: null | {
    modo: string; hedge_mode: boolean; stop_loss_pct: number; capital_usd: number;
    kill_switch: boolean; perda_dia: number; perda_maxima_dia_usd: number;
    max_so_override: number | null; tp_pct_override: number | null; base_pct_override: number | null;
  };
};

function IncidenteCard({ inc }: { inc: Incidente }) {
  const [aberto, setAberto] = useState(false);
  const [ctx, setCtx] = useState<Contexto | null>(null);
  const [loadingCtx, setLoadingCtx] = useState(false);
  const { hora, data, utc } = toCuiaba(inc.ts);
  const motivo = motivoIncidente(inc);
  const Icon = motivo.icon === "up" ? TrendingUp : motivo.icon === "down" ? TrendingDown : AlertTriangle;
  const iconColor =
    motivo.icon === "up" ? "text-[color:var(--loss)]" : motivo.icon === "down" ? "text-[color:var(--loss)]" : "text-[color:var(--accent-gold)]";

  async function carregarContexto() {
    if (ctx || loadingCtx) return;
    setLoadingCtx(true);
    const t0 = new Date(inc.ts).getTime();
    const janelaInicio = new Date(t0 - 30 * 60 * 1000).toISOString();
    const janelaFim = new Date(t0 + 5 * 60 * 1000).toISOString();
    const eventosInicio = new Date(t0 - 10 * 60 * 1000).toISOString();
    const eventosFim = new Date(t0 + 10 * 60 * 1000).toISOString();

    const [{ data: od }, { data: ev }, { data: pd }] = await Promise.all([
      supabase
        .from("ordens_log")
        .select("id, portfolio_id, symbol, lado, tipo, preco, pnl_usd, created_at")
        .eq("portfolio_id", inc.portfolio_id)
        .in("symbol", inc.ordens.map((o) => o.symbol))
        .gte("created_at", janelaInicio)
        .lte("created_at", janelaFim)
        .order("created_at", { ascending: true })
        .limit(500),
      supabase
        .from("eventos_log")
        .select("id, nivel, mensagem, created_at")
        .eq("portfolio_id", inc.portfolio_id)
        .gte("created_at", eventosInicio)
        .lte("created_at", eventosFim)
        .order("created_at", { ascending: true })
        .limit(50),
      supabase
        .from("portfolios")
        .select("modo, hedge_mode, stop_loss_pct, capital_usd, kill_switch, perda_dia, perda_maxima_dia_usd, max_so_override, tp_pct_override, base_pct_override")
        .eq("id", inc.portfolio_id)
        .maybeSingle(),
    ]);

    setCtx({
      ordensJanela: (od ?? []) as Ordem[],
      eventos: (ev ?? []) as any[],
      portfolioSnap: pd as any,
    });
    setLoadingCtx(false);
  }

  function toggle() {
    const proximo = !aberto;
    setAberto(proximo);
    if (proximo) carregarContexto();
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)]">
      <button onClick={toggle} className="flex w-full items-center gap-3 p-3 text-left transition hover:bg-[color:var(--background)]/40">
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--background)] ${iconColor}`}>
          <Icon size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] text-[color:var(--foreground)]">
            <span className="font-medium">{motivo.titulo}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[color:var(--fg-secondary)]">
            <span className="inline-flex items-center gap-1">
              <Clock size={11} /> {data} · {hora} Cuiabá
            </span>
            <span className="opacity-60">({utc})</span>
            <span>·</span>
            <span>{inc.portfolio_nome}</span>
            <span>·</span>
            <span>{inc.moedas.length} moeda{inc.moedas.length !== 1 ? "s" : ""}</span>
          </div>
        </div>
        <div className="text-right">
          <div className={`font-display text-base ${pnlColor(inc.pnl_total)}`}>{formatUsd(inc.pnl_total)}</div>
          <ChevronRight size={14} className={`ml-auto text-[color:var(--fg-secondary)] transition ${aberto ? "rotate-90" : ""}`} />
        </div>
      </button>

      {aberto && (
        <div className="border-t border-[color:var(--border)] bg-[color:var(--background)]/40 px-3 py-3">
          <p className="mb-3 text-[12px] leading-relaxed text-[color:var(--foreground)]/85">{motivo.explicacao}</p>

          <div className="mb-3 grid grid-cols-2 gap-2 text-center">
            <div className="rounded-lg bg-[color:var(--card)] p-2">
              <div className="caps text-[9px] text-[color:var(--fg-secondary)]">long</div>
              <div className={`mt-0.5 text-sm ${pnlColor(inc.long_pnl)}`}>{formatUsd(inc.long_pnl)}</div>
            </div>
            <div className="rounded-lg bg-[color:var(--card)] p-2">
              <div className="caps text-[9px] text-[color:var(--fg-secondary)]">short</div>
              <div className={`mt-0.5 text-sm ${pnlColor(inc.short_pnl)}`}>{formatUsd(inc.short_pnl)}</div>
            </div>
          </div>

          {/* Análise por moeda: entrada do ciclo, preço médio, movimento, SOs fired */}
          <div className="caps mb-1.5 text-[9px] text-[color:var(--fg-secondary)]">anatomia por moeda</div>
          <div className="mb-3 space-y-1.5">
            {inc.ordens.map((o) => {
              const historico = ctx?.ordensJanela.filter((x) => x.symbol === o.symbol && x.lado === o.lado && new Date(x.created_at).getTime() <= new Date(o.created_at).getTime()) ?? [];
              const opens = historico.filter((x) => x.tipo === "add_first" || x.tipo === "open" || x.tipo === "start");
              const safeties = historico.filter((x) => x.tipo === "safety" || x.tipo === "so" || x.tipo === "add");
              const cicloInicio = opens[0]?.created_at;
              const precoAbertura = Number(opens[0]?.preco ?? o.preco);
              const stopPreco = Number(o.preco);
              const moveContraPct = precoAbertura > 0 ? ((stopPreco - precoAbertura) / precoAbertura) * 100 : 0;
              const duracaoMin = cicloInicio ? Math.round((new Date(o.created_at).getTime() - new Date(cicloInicio).getTime()) / 60000) : null;
              return (
                <div key={o.id} className="rounded-lg bg-[color:var(--card)] p-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[color:var(--foreground)]">{o.symbol.replace("USDT", "")}</span>
                      <span className={`caps text-[9px] ${o.lado === "long" ? "text-[color:var(--info)]" : "text-[color:var(--accent-gold)]"}`}>{o.lado}</span>
                    </div>
                    <span className={`font-mono text-[12px] ${pnlColor(o.pnl_usd)}`}>{formatUsd(o.pnl_usd)}</span>
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-[color:var(--fg-secondary)] sm:grid-cols-4">
                    <span>abriu <span className="font-mono text-[color:var(--foreground)]/80">{precoAbertura ? precoAbertura.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "?"}</span></span>
                    <span>estopou <span className="font-mono text-[color:var(--foreground)]/80">{stopPreco.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span></span>
                    <span>movimento <span className={`font-mono ${moveContraPct >= 0 ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}`}>{moveContraPct >= 0 ? "+" : ""}{moveContraPct.toFixed(2)}%</span></span>
                    <span>duração {duracaoMin != null ? `${duracaoMin} min` : "—"}</span>
                    <span>safeties {safeties.length}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Timeline detalhada dos ticks anteriores */}
          {loadingCtx && (
            <div className="rounded-lg bg-[color:var(--card)] p-3 text-center text-[11px] text-[color:var(--fg-secondary)]">carregando timeline…</div>
          )}
          {ctx && ctx.ordensJanela.length > 0 && (
            <>
              <div className="caps mb-1.5 text-[9px] text-[color:var(--fg-secondary)]">linha do tempo (30 min antes → 5 min depois)</div>
              <div className="mb-3 max-h-52 overflow-y-auto rounded-lg bg-[color:var(--card)] p-2">
                {ctx.ordensJanela.map((x) => {
                  const dt = toCuiaba(x.created_at);
                  const delta = Math.round((new Date(x.created_at).getTime() - new Date(inc.ts).getTime()) / 60000);
                  const tipoIcon = x.tipo === "stop" ? "🔴" : x.tipo === "tp" ? "🟢" : x.tipo === "safety" || x.tipo === "add" || x.tipo === "so" ? "🟡" : "⚪";
                  return (
                    <div key={x.id} className="flex items-center gap-2 py-0.5 text-[11px]">
                      <span className="w-14 shrink-0 font-mono text-[color:var(--fg-muted)]">{dt.hora}</span>
                      <span className="w-10 shrink-0 text-right font-mono text-[color:var(--fg-muted)]">{delta > 0 ? "+" : ""}{delta}m</span>
                      <span className="w-4 shrink-0">{tipoIcon}</span>
                      <span className="w-16 shrink-0 text-[color:var(--foreground)]">{x.symbol.replace("USDT", "")}</span>
                      <span className={`w-10 shrink-0 caps text-[9px] ${x.lado === "long" ? "text-[color:var(--info)]" : "text-[color:var(--accent-gold)]"}`}>{x.lado ?? ""}</span>
                      <span className="w-16 shrink-0 text-[color:var(--fg-secondary)]">{x.tipo}</span>
                      <span className="flex-1 truncate font-mono text-[10px] text-[color:var(--fg-muted)]">@ {Number(x.preco).toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>
                      {x.pnl_usd != null && <span className={`shrink-0 font-mono text-[10px] ${pnlColor(x.pnl_usd)}`}>{formatUsd(x.pnl_usd)}</span>}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Snapshot da config vigente */}
          {ctx?.portfolioSnap && (
            <>
              <div className="caps mb-1.5 text-[9px] text-[color:var(--fg-secondary)]">estado do portfólio no momento</div>
              <div className="mb-3 grid grid-cols-2 gap-2 rounded-lg bg-[color:var(--card)] p-2 text-[11px] sm:grid-cols-4">
                <div><span className="text-[color:var(--fg-muted)]">modo</span> <span className="text-[color:var(--foreground)]">{ctx.portfolioSnap.modo}</span></div>
                <div><span className="text-[color:var(--fg-muted)]">hedge</span> <span className="text-[color:var(--foreground)]">{ctx.portfolioSnap.hedge_mode ? "sim" : "não"}</span></div>
                <div><span className="text-[color:var(--fg-muted)]">stop</span> <span className="text-[color:var(--foreground)]">{Number(ctx.portfolioSnap.stop_loss_pct).toFixed(2)}%</span></div>
                <div><span className="text-[color:var(--fg-muted)]">capital</span> <span className="text-[color:var(--foreground)]">{formatUsd(ctx.portfolioSnap.capital_usd)}</span></div>
                <div><span className="text-[color:var(--fg-muted)]">perda dia</span> <span className={pnlColor(-Math.abs(Number(ctx.portfolioSnap.perda_dia)))}>{formatUsd(-Math.abs(Number(ctx.portfolioSnap.perda_dia)))}</span></div>
                <div><span className="text-[color:var(--fg-muted)]">limite dia</span> <span className="text-[color:var(--foreground)]">{formatUsd(-Math.abs(Number(ctx.portfolioSnap.perda_maxima_dia_usd)))}</span></div>
                <div><span className="text-[color:var(--fg-muted)]">kill switch</span> <span className={ctx.portfolioSnap.kill_switch ? "text-[color:var(--loss)]" : "text-[color:var(--profit)]"}>{ctx.portfolioSnap.kill_switch ? "ATIVO" : "off"}</span></div>
                <div><span className="text-[color:var(--fg-muted)]">max SO</span> <span className="text-[color:var(--foreground)]">{ctx.portfolioSnap.max_so_override ?? "padrão"}</span></div>
              </div>
            </>
          )}

          {/* Eventos relacionados */}
          {ctx && ctx.eventos.length > 0 && (
            <>
              <div className="caps mb-1.5 text-[9px] text-[color:var(--fg-secondary)]">eventos do sistema (±10 min)</div>
              <div className="mb-3 space-y-0.5 rounded-lg bg-[color:var(--card)] p-2">
                {ctx.eventos.map((e) => {
                  const dt = toCuiaba(e.created_at);
                  const cor = e.nivel === "error" ? "text-[color:var(--loss)]" : e.nivel === "warn" ? "text-[color:var(--accent-gold)]" : "text-[color:var(--fg-secondary)]";
                  return (
                    <div key={e.id} className="flex gap-2 text-[11px]">
                      <span className="w-14 shrink-0 font-mono text-[color:var(--fg-muted)]">{dt.hora}</span>
                      <span className={`w-12 shrink-0 caps text-[9px] ${cor}`}>{e.nivel}</span>
                      <span className="flex-1 text-[color:var(--foreground)]/80">{e.mensagem}</span>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Prevenção */}
          <div className="rounded-lg border border-[color:var(--accent-gold)]/30 bg-[color:var(--accent-gold)]/5 p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-[color:var(--accent-gold)]">
              <Zap size={12} /> pra próxima vez
            </div>
            <p className="text-[11px] leading-relaxed text-[color:var(--foreground)]/85">
              {gerarPrevencao(inc, motivo, ctx)}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Link to="/backtest" className="inline-flex items-center gap-1 rounded-full border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold)]/10 px-2.5 py-1 text-[10px] text-[color:var(--accent-gold)] hover:bg-[color:var(--accent-gold)]/20">
                <Shield size={11} /> testar essa persona no backtest
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Gera sugestão contextual de como evitar esse tipo de incidente na próxima vez.
function gerarPrevencao(inc: Incidente, motivo: { titulo: string; icon: string }, ctx: Contexto | null): string {
  const nMoedas = inc.moedas.length;
  const totalSafeties = ctx?.ordensJanela.filter((x) => x.tipo === "safety" || x.tipo === "so" || x.tipo === "add").length ?? 0;
  const stopPct = Number(ctx?.portfolioSnap?.stop_loss_pct ?? 0);
  const hedge = !!ctx?.portfolioSnap?.hedge_mode;

  if (motivo.icon === "up" && hedge) {
    return `Foi um pump — o short apanhou em ${nMoedas} moedas. Considere: (a) reduzir first_order_short pra apanhar menos por candle; (b) aumentar o stop_loss_pct atual de ${stopPct.toFixed(1)}% se você aguenta esperar mais uma perna; (c) desligar hedge quando o filtro de tendência aponta rally claro. Antes de mudar, roda no backtest o cenário "Pump Explosivo".`;
  }
  if (motivo.icon === "down" && hedge) {
    return `Queda em bloco derrubou o long. Considere: (a) reduzir first_order_long; (b) tirar a moeda mais volátil (maior alavancagem) do portfólio; (c) confirmar filtro de tendência ativo. Vale rodar no backtest o cenário "COVID Crash" ou "FTX Collapse" com esta persona.`;
  }
  if (motivo.titulo.includes("isolado")) {
    return `Foi stop isolado, sem cascata. Provavelmente reversão local de uma moeda só. Se essa moeda estopa com frequência, ela pode não combinar com o modo atual — teste tirar do portfólio ou trocar o modo pra um mais conservador.`;
  }
  const safetyText = totalSafeties > 0 ? `${totalSafeties} safeties dispararam antes do estopo — a grade absorveu, mas não bastou.` : "Nenhuma safety chegou a disparar antes do estopo — foi tranco rápido.";
  return `${safetyText} Ajuste candidato: aumentar stop_loss_pct de ${stopPct.toFixed(1)}% pra dar mais fôlego, ou reduzir first_order pra escala de perda menor. Antes de aplicar, testa no backtest com o cenário mais parecido.`;
}
