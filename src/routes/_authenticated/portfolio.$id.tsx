import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { callEdge } from "@/lib/edge";
import { formatUsd, pnlColor, MODOS_META } from "@/lib/modos";
import { LayerBars, HoldToFire, Sparkline, useCascade } from "@/lib/ui";
import { InfoTip } from "@/lib/glossary";
import { ExecBadge, FakeChip } from "@/components/ExecBadge";
import { PnlCalendarMonth } from "@/components/PnlCalendar";
import { anatomiaLucro } from "@/lib/optimizer";
import { gradeTotalUsd, orcamentoMoeda, piorCasoMargemPortfolio, camadasTotais, slTone, liquidacaoPct, type Estrategia, type MoedaConfig } from "@/lib/estrategias";
import { minOrderFor } from "@/lib/validators";
import { toast } from "sonner";
import { confirm } from "@/lib/confirm";
import { ChevronLeft, Play, History, AlertTriangle, ChevronDown, MoreVertical, Archive, Trash2, Settings, X, RefreshCw, Plus } from "lucide-react";
import { ResumeSafetyDialog } from "@/components/ResumeSafetyDialog";
import { useHlUniverse, envAlvoForContext, toHl, type HlEnv } from "@/lib/hlUniverse";
import { HlBadge } from "@/components/HlBadge";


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
  const [configs, setConfigs] = useState<Record<string, any>>({});
  const [estrategias, setEstrategias] = useState<Record<string, any>>({});
  const [ordensCal, setOrdensCal] = useState<{ created_at: string; pnl_usd: number | null; dry_run: boolean }[]>([]);
  const [resumeOpen, setResumeOpen] = useState(false);

  async function load() {
    const sinceCal = new Date(); sinceCal.setDate(sinceCal.getDate() - 90);
    const [{ data: pd }, { data: md }, { data: od }, { data: cd }, { data: ed }, { data: oc }] = await Promise.all([
      supabase.from("portfolios").select("*").eq("id", id).maybeSingle(),
      supabase.from("moedas_estado").select("*").eq("portfolio_id", id).order("symbol"),
      supabase.from("ordens_log").select("*").eq("portfolio_id", id).order("created_at", { ascending: false }).limit(60),
      supabase.from("moedas_config").select("*").eq("portfolio_id", id),
      supabase.from("config_estrategias").select("*"),
      supabase.from("ordens_log").select("created_at, pnl_usd, dry_run").eq("portfolio_id", id).not("pnl_usd", "is", null).gte("created_at", sinceCal.toISOString()).limit(2000),
    ]);
    setP(pd); setMoedas(md ?? []); setOrdens((od ?? []) as any);
    setOrdensCal((oc ?? []) as any);
    const cMap: Record<string, any> = {};
    for (const c of (cd ?? []) as any[]) cMap[c.symbol] = c;
    setConfigs(cMap);
    const eMap: Record<string, any> = {};
    for (const e of (ed ?? []) as any[]) eMap[e.estrategia] = e;
    setEstrategias(eMap);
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

  useEffect(() => {
    const symbols = moedas.filter((m) => m.ciclo_ativo).map((m) => m.symbol);
    if (symbols.length === 0) return;
    async function tick() {
      const out: Record<string, number> = {};
      await Promise.all(symbols.map(async (s) => {
        try {
          const r = await fetch(`https://api.bitget.com/api/v2/mix/market/ticker?productType=USDT-FUTURES&symbol=${s}`);
          const j = await r.json();
          const row = Array.isArray(j?.data) ? j.data[0] : j?.data;
          const px = parseFloat(row?.lastPr ?? "");
          if (Number.isFinite(px)) out[s] = px;
        } catch { /* noop */ }
      }));
      setPrices((prev) => ({ ...prev, ...out }));
    }
    tick();
    const t = setInterval(tick, 8000);
    return () => clearInterval(t);
  }, [moedas]);

  const sparkPoints = useMemo(() => {
    const rev = [...ordens].filter((o) => o.pnl_usd != null).reverse();
    let acc = 0;
    const pts = rev.map((o) => { acc += Number(o.pnl_usd); return acc; });
    return pts.slice(-40);
  }, [ordens]);

  // Universe HL — hook precisa ser chamado antes do early return pra manter ordem estável.
  const hlBoth = useHlUniverse("both");

  if (!p) return <div className="grid gap-3"><div className="h-40 rounded-[14px] shimmer" /></div>;

  const modo = MODOS_META.find((m) => m.key === p.modo);
  const pausadoAte = p.pausado_ate && new Date(p.pausado_ate) > new Date() ? new Date(p.pausado_ate) : null;

  const capital = Number(p.capital_usd);
  const equityNow = capital + Number(p.lucro_acumulado);
  const cut = Number(p.equity_guard_cut_loss_usd ?? capital * 0.7);
  const meta = Number(p.profit_guard_transfer_at_usd ?? capital * 1.3);
  const pos = Math.max(0, Math.min(1, (equityNow - cut) / Math.max(1, meta - cut)));

  async function doCloseAll() {
    try { await callEdge("close-all", { portfolio_id: id }); toast.success("Todas as posições fechadas · portfólio parado"); }
    catch (e: any) { toast.error(e.message); }
  }
  async function doRestartAll() {
    const paused = visibleMoedas.filter((m: any) => m.pausada);
    if (paused.length === 0) { toast.info("Nenhuma moeda pausada para reiniciar"); return; }
    if (!(await confirm({
      title: "Reiniciar todas as moedas pausadas?",
      description: `Isso vai limpar o erro de ${paused.length} moeda(s) e rearmar o ponto de entrada. Não fecha posições abertas.`,
      confirmText: "Reiniciar todas",
    }))) return;
    try { await callEdge("comando", { action: "restart_all_moedas", portfolio_id: id }); toast.success(`${paused.length} moeda(s) reiniciadas`); }
    catch (e: any) { toast.error(e.message); }
  }
  async function doRetomar() {
    // Antes de mostrar o dialog de análise, garante que o kill_switch pode ser desligado.
    setResumeOpen(true);
  }
  async function confirmRetomar() {
    try {
      await callEdge("comando", { action: "retomar_portfolio", portfolio_id: id });
      toast.success("Portfólio retomado");
      setResumeOpen(false);
    } catch (e: any) { toast.error(e.message); }
  }
  async function closeAllFromDialog() {
    try {
      await callEdge("close-all", { portfolio_id: id });
      toast.success("Posições fechadas. Retome quando quiser — sem exposição pendente.");
      setResumeOpen(false);
    } catch (e: any) { toast.error(e.message); }
  }
  async function toggleTrendFilter(v: boolean) {
    const { error } = await supabase.from("portfolios").update({ filtro_tendencia_ativo: v }).eq("id", id);
    if (error) toast.error(error.message);
    else setP({ ...p, filtro_tendencia_ativo: v });
  }
  async function patchPortfolio(patch: Record<string, unknown>, optimistic?: Record<string, unknown>) {
    const { error } = await (supabase as any).from("portfolios").update(patch).eq("id", id);
    if (error) toast.error(error.message);
    else setP({ ...p, ...(optimistic ?? patch) });
  }

  // V4 · Faixa 1 (hedge OFF) esconde o lado SHORT: engine-tick já bloqueia (cfg.posicao === "long" && isShort → return).
  // Só contam/renderizam as linhas de moedas_estado que o motor efetivamente vai operar segundo cfg.posicao.
  const visibleMoedas = moedas.filter((m: any) => {
    const c = configs[m.symbol];
    if (!c) return true;
    if (c.posicao === "long" && m.lado_hint === "short") return false;
    if (c.posicao === "short" && m.lado_hint === "long") return false;
    return true;
  });
  // V3 · item 6 — freio de correlação (cálculo local a partir do estado carregado).
  const totalCoins = visibleMoedas.length;
  const stressed = visibleMoedas.filter((m: any) => (m.so_usadas ?? 0) >= 3).length;
  const stressPct = totalCoins > 0 ? stressed / totalCoins : 0;
  const correlacaoAtiva = totalCoins >= 2 && stressPct >= 0.6;

  // V4 · item 10 — orçamento de pior caso = MARGEM comprometida por portfólio (respeita
  // one-way vs hedge). Usa a fonte única `piorCasoMargemPortfolio` que trata Hyperliquid
  // one-way como MAX(long, short) — não dobra quando posicao=long+short.
  const maxSoOverride = p.max_so_override != null ? Number(p.max_so_override) : null;
  const orcamentoAtual = piorCasoMargemPortfolio(p as any, Object.values(configs) as any, estrategias as any);
  const orcPctCapital = capital > 0 ? (orcamentoAtual / capital) * 100 : 0;
  const orcTone = orcPctCapital > 100 ? "loss" : orcPctCapital >= 85 ? "warn" : "ok";

  // Posições abertas expostas ao diálogo de análise pré-retomar.
  const openPositions = moedas
    .filter((m: any) => m.ciclo_ativo && m.preco_medio && m.qtd_total)
    .map((m: any) => ({
      symbol: m.symbol,
      lado: (m.lado ?? m.lado_hint) as "long" | "short",
      preco_medio: Number(m.preco_medio),
      qtd_total: Number(m.qtd_total),
      so_usadas: Number(m.so_usadas ?? 0),
      stop_loss_pct: Number(p.stop_loss_pct ?? 7),
      alavancagem: Number(configs[m.symbol]?.alavancagem ?? 1),
    }));

  return (
    <div className="space-y-5">
      <ResumeSafetyDialog
        open={resumeOpen}
        onClose={() => setResumeOpen(false)}
        onConfirm={confirmRetomar}
        onCloseAll={closeAllFromDialog}
        positions={openPositions}
      />
      <button onClick={() => navigate({ to: "/dashboard" })} className="flex items-center gap-1 text-xs text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]">
        <ChevronLeft size={14} /> dashboard
      </button>


      {/* Header card */}
      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <EditableName value={p.nome} onSave={(v: string) => patchPortfolio({ nome: v }, { nome: v })} />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <ExecBadge modo={p.execucao_modo} />
              <span className="rounded-full bg-[color:var(--accent-gold-soft)] px-2 py-0.5 text-[10px] text-[color:var(--accent-gold)]">{modo?.label}</span>
              <span className="mono text-[11px] text-[color:var(--fg-secondary)]">capital ${capital.toLocaleString("en-US")}</span>
              {p.hedge_mode && (
                <span className="caps rounded-sm border border-[color:var(--info)]/40 px-1.5 py-0.5 text-[9px] text-[color:var(--info)] inline-flex items-center">
                  hedge
                  <InfoTip slug="hedge" />
                </span>
              )}
              {p.kill_switch && (
                <span className="caps rounded-sm border border-[color:var(--loss)]/50 bg-[color:var(--loss)]/10 px-1.5 py-0.5 text-[9px] text-[color:var(--loss)] inline-flex items-center gap-1">
                  KILL SWITCH{p.kill_switch_motivo ? ` · ${p.kill_switch_motivo}` : ""}
                </span>
              )}
            </div>
          </div>
          <PortfolioMenu portfolio={p} moedas={moedas} onDone={() => navigate({ to: "/dashboard" })} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label="lucro acumulado" tip="Soma dos ciclos fechados neste portfólio (cache; fonte canônica: view v_portfolio_pnl_realized). Já é dinheiro travado, líquido de taxas." value={formatUsd(p.lucro_acumulado)} tone={pnlColor(p.lucro_acumulado)} suffix={<><FakeChip modo={p.execucao_modo} />{capital > 0 && (<span className={`mono ml-2 text-[12px] ${pnlColor(p.lucro_acumulado)}`}>{Number(p.lucro_acumulado) > 0 ? "+" : Number(p.lucro_acumulado) < 0 ? "−" : ""}{Math.abs((Number(p.lucro_acumulado) / capital) * 100).toFixed(2)}%</span>)}</>} />
          <Stat label="perda do dia" tip="Soma dos SLs disparados hoje. Ao bater a Perda Máxima do Dia, o robô pausa por 24h." value={Number(p.perda_dia) > 0 ? `−$${Number(p.perda_dia).toFixed(2)}` : "$0.00"} tone={Number(p.perda_dia) > 0 ? "text-[color:var(--loss)]" : "text-[color:var(--fg-secondary)]"} />
        </div>
        <div className="mt-2 flex items-baseline justify-between text-[11px]">
          <span className="caps text-[10px] text-[color:var(--fg-muted)] flex items-center">
            taxas pagas <InfoTip text="Soma das taxas de todos os ciclos (maker + taker) desde a criação do portfólio. Reduz o lucro bruto." />
          </span>
          <span className="mono text-[color:var(--fg-secondary)]">−${Number(p.taxas_acumuladas_usd ?? 0).toFixed(2)}</span>
        </div>

        {/* V4 · item 10 — orçamento de pior caso derivado das configs atuais das moedas */}
        {orcamentoAtual > 0 && (
          <div className="mt-3">
            <div className="flex items-baseline justify-between text-[11px]">
              <span className="caps text-[10px] text-[color:var(--fg-muted)] flex items-center">
                orçamento de pior caso
                <InfoTip text="Soma da grade completa (1ª ordem + todas as camadas) de todas as moedas, respeitando dobrar 1ª ordem e lado (long/short/hedge). Se >85% do capital, o mercado forte contra pode não ter margem; >100% liquida com grade cheia." />
              </span>
              <span className={`mono ${orcTone === "loss" ? "text-[color:var(--loss)]" : orcTone === "warn" ? "text-[color:var(--accent-gold)]" : "text-[color:var(--fg-secondary)]"}`}>
                ${orcamentoAtual.toFixed(0)} · {orcPctCapital.toFixed(0)}% do capital
              </span>
            </div>
            <div className="mt-1 h-[4px] rounded-full bg-[color:var(--surface-muted)] overflow-hidden">
              <div
                className={`h-full transition-all ${orcTone === "loss" ? "bg-[color:var(--loss)]" : orcTone === "warn" ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--profit)]"}`}
                style={{ width: `${Math.min(100, orcPctCapital)}%` }}
              />
            </div>
            {orcTone !== "ok" && (
              <div className={`mt-2 rounded-[8px] border p-2 text-[11px] flex items-start gap-2 ${
                orcTone === "loss"
                  ? "border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 text-[color:var(--loss)]"
                  : "border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold-soft)] text-[color:var(--accent-gold)]"
              }`}>
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                <span>
                  {orcTone === "loss"
                    ? `Grade cheia excede o capital em ${(orcPctCapital - 100).toFixed(0)}%. Reduza a 1ª ordem, camadas ou desligue "dobrar 1ª" em alguma moeda.`
                    : `Grade cheia consome ${orcPctCapital.toFixed(0)}% do capital. Sem folga para variação do preço médio — considere reduzir 1ª ordem ou camadas.`}
                </span>
              </div>
            )}
          </div>
        )}



        {/* Equity range */}
        <div className="mt-5">
          <div className="flex justify-between caps text-[10px] text-[color:var(--fg-secondary)]">
            <span className="flex items-center">cut loss <InfoTip slug="equity-guard" /></span>
            <span>equity ${equityNow.toFixed(0)}</span>
            <span className="flex items-center">meta lucro <InfoTip slug="profit-guard" /></span>
          </div>
          <div className="relative mt-1.5 h-[6px] rounded-full bg-[color:var(--surface-muted)]">
            <div className="absolute inset-y-0 left-0 w-px bg-[color:var(--loss)]" />
            <div className="absolute inset-y-0 right-0 w-px bg-[color:var(--accent-gold)]" />
            <div className="absolute -top-1 h-3 w-0.5 bg-[color:var(--foreground)]" style={{ left: `${pos * 100}%` }} />
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[color:var(--fg-muted)]">
            <span>${cut.toFixed(0)}</span>
            <span>${meta.toFixed(0)}</span>
          </div>
        </div>

        <MetasCard p={p} capital={capital} equityNow={equityNow} onPatch={patchPortfolio} />

        {pausadoAte && (
          <div className="mt-4 flex items-center gap-2 rounded-[8px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold-soft)] p-2.5 text-[11px] text-[color:var(--accent-gold)]">
            <AlertTriangle size={13} /> pausado até {pausadoAte.toLocaleString()}
          </div>
        )}

        <div className="mt-4 flex gap-2">
          {p.parado || p.kill_switch ? (
            <button onClick={doRetomar} className="flex flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px">
              <Play size={14} /> Retomar
            </button>
          ) : (
            <HoldToFire onFire={doCloseAll} />
          )}
          <Link to="/history/$id" params={{ id }} className="flex items-center justify-center rounded-[10px] border border-[color:var(--border)] px-4 text-[color:var(--fg-secondary)] transition hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]">
            <History size={15} />
          </Link>
        </div>
        {!p.parado && (
          <p className="mt-2 text-[11px] leading-snug" style={{ color: "#8A8F9E" }}>
            Segurar fecha TODAS as posições a mercado e para o robô. Lucros e perdas flutuantes viram definitivos.
          </p>
        )}
      </section>

      {sparkPoints.length >= 2 && (
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
          <div className="caps text-[10px] text-[color:var(--fg-secondary)]">lucro acumulado · série</div>
          <div className="mt-3">
            <Sparkline data={sparkPoints} width={640} height={80} />
          </div>
        </section>
      )}

      {/* V3 · guards inteligentes (filtro de tendência + freio de correlação) */}
      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <div className="caps text-[12px]">guards inteligentes</div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] text-[color:var(--foreground)] flex items-center">
              filtro de tendência
              <InfoTip text="Se ligado, o engine só abre grid LONG quando o preço estiver acima da média de 7 dias (SMA168 · 1h), e SHORT quando abaixo. Evita comprar em bear prolongado — na simulação, reduziu ruína em bear de 15% para 0%." />
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: "#8A8F9E" }}>
              Bloqueia abrir novo ciclo contra a tendência de 7 dias. Ciclos abertos seguem normalmente.
            </p>
          </div>
          <TrendSwitch value={p.filtro_tendencia_ativo !== false} onChange={toggleTrendFilter} />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-[color:var(--hairline)] pt-3">
          <div className="min-w-0">
            <div className="text-[12px] text-[color:var(--foreground)] flex items-center">
              freio de correlação
              <InfoTip text="Se ≥ 60% das moedas do portfólio estiverem simultaneamente com 3+ camadas usadas, o engine suspende abertura de ciclos novos em todas até normalizar. Cripto tende a cair em bloco — evita empilhar novas entradas dentro de um crash." />
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: "#8A8F9E" }}>
              Mercado caindo em bloco → não abre mais grids novos até acalmar.
            </p>
          </div>
          <div
            className="rounded-sm border px-2 py-1 caps text-[10px] mono"
            style={correlacaoAtiva
              ? { borderColor: "var(--accent-gold)", color: "var(--accent-gold)", background: "var(--accent-gold-soft)" }
              : { borderColor: "var(--hairline)", color: "var(--fg-muted)" }}
          >
            {correlacaoAtiva ? `ativo · ${stressed}/${totalCoins}` : `ok · ${stressed}/${totalCoins}`}
          </div>
        </div>
        {correlacaoAtiva && (
          <div className="mt-3 rounded-[8px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold-soft)] p-2.5 text-[11px] text-[color:var(--accent-gold)] flex items-start gap-2">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span>Freio de correlação ativo: {stressed} de {totalCoins} moedas em stress (≥3 camadas). O engine não abrirá ciclos novos até essa proporção cair abaixo de 60%.</span>
          </div>
        )}
      </section>

      <ExecucaoCard p={p} patch={patchPortfolio} />

      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="caps text-[12px]">moedas</h2>
          <div className="flex items-center gap-2">
            {visibleMoedas.some((m: any) => m.pausada) && (
              <button onClick={doRestartAll}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[color:var(--border)] px-2.5 py-1 text-[11px] text-[color:var(--accent-gold)] transition hover:border-[color:var(--accent-gold)] hover:bg-[color:var(--accent-gold-soft)]">
                <RefreshCw size={12} /> reiniciar todos
              </button>
            )}
            <span className="mono text-[11px] text-[color:var(--fg-muted)]">{visibleMoedas.length}</span>
          </div>
        </div>
        {(() => {
          const envAlvo: HlEnv = envAlvoForContext({
            credentialEnv: p.execucao_modo === "testnet" || p.execucao_modo === "mainnet" ? p.execucao_modo : null,
            execucaoModo: p.execucao_modo,
          });
          const universoAlvo = envAlvo === "mainnet" ? hlBoth.mainnet : hlBoth.testnet;
          const fora = universoAlvo.size > 0
            ? visibleMoedas.filter((m: any) => !universoAlvo.has(toHl(m.symbol))).map((m: any) => m.symbol)
            : [];
          return fora.length > 0 ? (
            <div className="mb-3 rounded-[10px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold)]/5 p-3 text-[11px] text-[color:var(--accent-gold)] flex items-start gap-2">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <div>
                Pares fora do universe Hyperliquid <b>{envAlvo}</b>: <span className="mono">{fora.join(", ")}</span>. O engine pausa cada moeda ausente com aviso claro — troque o par pra evitar silêncio quando ligar em real.
              </div>
            </div>
          ) : null;
        })()}
        <AddCoinInline portfolio={p} existing={moedas.map((m: any) => m.symbol)} defaultEstrategia={Object.keys(estrategias)[0] ?? "ai"} onAdded={load} />
        <div className="grid gap-2">
          {visibleMoedas.map((m, i) => (
            <MoedaCard key={m.id} m={m} portfolioId={id} livePrice={prices[m.symbol]} index={i}
              portfolio={p} cfg={configs[m.symbol]} est={configs[m.symbol] ? estrategias[configs[m.symbol].estrategia] : null}
              estrategias={estrategias} onSaved={load} />
          ))}
        </div>

      </section>

      {/* Calendário de ganhos — heatmap mensal do PnL fechado (fonte: ordens_log).
          Split em REAL (dry_run=false, ordens de mainnet) e FAKE (dry_run=true, sim/testnet).
          Isso deixa claro qual dinheiro entrou no bolso vs qual é ensaio. */}
      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="caps text-[12px] flex items-center gap-1.5">
            calendário de ganhos — real
            <span className="rounded-full border border-[color:var(--profit)]/40 bg-[color:var(--profit)]/10 px-1.5 py-[1px] text-[9px] uppercase tracking-wider text-[color:var(--profit)]">mainnet</span>
          </h2>
          <InfoTip text="PnL fechado por dia SÓ das ordens reais (dry_run=false), ou seja, mainnet. Enquanto o portfólio nunca operou em mainnet, este calendário fica vazio — e isso é o esperado." />
        </div>
        {ordensCal.some((o) => o.dry_run === false) ? (
          <PnlCalendarMonth ordens={ordensCal.filter((o) => o.dry_run === false)} />
        ) : (
          <div className="rounded-[8px] border border-dashed border-[color:var(--border)] p-6 text-center text-[11px] text-[color:var(--fg-muted)]">
            Sem ordens reais fechadas ainda. Quando o portfólio rodar em <b>mainnet</b>, o heatmap real aparece aqui.
          </div>
        )}
      </section>

      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="caps text-[12px] flex items-center gap-1.5">
            calendário de ganhos — fake
            <FakeChip modo={p.execucao_modo === "mainnet" ? "testnet" : p.execucao_modo} />
          </h2>
          <InfoTip text="PnL fechado por dia das ordens de simulação/testnet (dry_run=true). Serve pra medir o desempenho antes de ligar mainnet. Buckets por dia LOCAL (Cuiabá, UTC-4)." />
        </div>
        <PnlCalendarMonth ordens={ordensCal.filter((o) => o.dry_run !== false)} />
      </section>
    </div>
  );
}

const ADD_COIN_SUGGESTIONS = [
  "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT",
  "DOGEUSDT", "SHIB1000USDT", "ADAUSDT", "LINKUSDT", "AVAXUSDT",
  "DOTUSDT", "ATOMUSDT", "NEARUSDT", "AAVEUSDT", "CRVUSDT",
];

function normalizeSymbol(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!s) return "";
  if (s === "SHIB") return "SHIB1000USDT";
  return s.endsWith("USDT") ? s : `${s}USDT`;
}

function AddCoinInline({ portfolio, existing, defaultEstrategia, onAdded }: { portfolio: any; existing: string[]; defaultEstrategia: string; onAdded: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const existingSet = new Set(existing);
  const envAlvo: HlEnv = envAlvoForContext({
    credentialEnv: portfolio?.execucao_modo === "testnet" || portfolio?.execucao_modo === "mainnet" ? portfolio.execucao_modo : null,
    execucaoModo: portfolio?.execucao_modo,
  });
  const hl = useHlUniverse("both");
  const universo = envAlvo === "mainnet" ? hl.mainnet : hl.testnet;
  const inUniverse = (s: string) => universo.size === 0 || universo.has(toHl(s));
  const suggestions = ADD_COIN_SUGGESTIONS.filter((s) => !existingSet.has(s));


  async function add(sym: string) {
    const symbol = normalizeSymbol(sym);
    if (!symbol) { toast.error("Símbolo inválido"); return; }
    if (existingSet.has(symbol)) { toast.error(`${symbol} já está no portfólio`); return; }
    if (!inUniverse(symbol)) { toast.error(`${symbol} não existe na Hyperliquid ${envAlvo}. Escolha outro par.`); return; }

    setBusy(true);
    try {
      const hedge = !!portfolio?.hedge_mode;
      const posicao: "long" | "short" | "long+short" = hedge ? "long+short" : "long";
      const firstUsd = Math.max(5, minOrderFor(symbol));
      const cfgPayload = {
        portfolio_id: portfolio.id,
        symbol,
        posicao,
        estrategia: defaultEstrategia,
        first_order_long_usd: firstUsd,
        first_order_short_usd: firstUsd,
        alavancagem: 2,
        dobrar_long: false,
        dobrar_short: false,
      };
      const { error: e1 } = await supabase.from("moedas_config").insert(cfgPayload as any);
      if (e1) throw e1;
      const lados = hedge ? ["long", "short"] : ["long"];
      const estados = lados.map((l) => ({ portfolio_id: portfolio.id, symbol, lado_hint: l }));
      const { error: e2 } = await supabase.from("moedas_estado").insert(estados as any);
      if (e2) throw e2;
      toast.success(`${symbol} adicionada`);
      setRaw("");
      setOpen(false);
      await onAdded();
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao adicionar moeda");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="mb-2 inline-flex items-center gap-1.5 rounded-[8px] border border-dashed border-[color:var(--border)] px-2.5 py-1.5 caps text-[10px] text-[color:var(--fg-secondary)] transition hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]">
        <Plus size={12} /> adicionar moeda
      </button>
    );
  }

  return (
    <div className="mb-2 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="caps text-[10px] text-[color:var(--fg-secondary)]">nova moeda</span>
        <button onClick={() => { setOpen(false); setRaw(""); }} className="text-[color:var(--fg-muted)] hover:text-[color:var(--foreground)]"><X size={14} /></button>
      </div>
      <div className="flex gap-2">
        <input value={raw} onChange={(e) => setRaw(e.target.value)}
          placeholder="ex.: SOL, LINK, BTCUSDT"
          className="flex-1 rounded-[8px] border border-[color:var(--border)] bg-transparent px-2.5 py-1.5 text-[12px] outline-none focus:border-[color:var(--accent-gold)]" />
        <button onClick={() => add(raw)} disabled={busy || !raw.trim()}
          className="rounded-[8px] border border-[color:var(--accent-gold)]/60 bg-[color:var(--accent-gold-soft)] px-3 py-1.5 caps text-[10px] text-[color:var(--accent-gold)] transition hover:bg-[color:var(--accent-gold)]/10 disabled:opacity-50">
          adicionar
        </button>
      </div>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((s) => {
            const ok = inUniverse(s);
            return (
              <button key={s} onClick={() => add(s)} disabled={busy || !ok}
                title={ok ? undefined : `indisponível na Hyperliquid ${envAlvo}`}
                className={`rounded-[6px] border px-2 py-0.5 mono text-[10px] transition disabled:opacity-40 ${
                  ok
                    ? "border-[color:var(--hairline)] text-[color:var(--fg-secondary)] hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]"
                    : "border-[color:var(--border)] text-[color:var(--fg-muted)] cursor-not-allowed"
                }`}>
                {s.replace(/USDT$/, "").replace(/^1000/, "1000·")}
                {!ok && <HlBadge ok={false} env={envAlvo} />}
              </button>
            );
          })}

        </div>
      )}
      <p className="mt-2 text-[10px] text-[color:var(--fg-muted)]">
        A moeda entra com estratégia padrão, 1ª ordem no mínimo da exchange e {portfolio?.hedge_mode ? "hedge long+short" : "só long"}. Edite depois no card.
      </p>
    </div>
  );
}
function TrendSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${value ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--surface-muted)]"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-[color:var(--background)] transition-all ${value ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

// Nome do portfólio editável inline no header. Clique → input; Enter/blur salva; Esc cancela.
// Fonte da verdade: portfolios.nome. Persistência via patchPortfolio (com optimistic update).
function EditableName({ value, onSave }: { value: string; onSave: (v: string) => Promise<void> | void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  async function commit() {
    const v = draft.trim();
    setEditing(false);
    if (!v || v === value) { setDraft(value); return; }
    await onSave(v);
  }
  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
          if (e.key === "Escape") { setDraft(value); setEditing(false); }
        }}
        className="caps text-[14px] bg-[color:var(--background)] border border-[color:var(--accent-gold)] rounded-sm px-1.5 py-0.5 outline-none min-w-[10ch]"
      />
    );
  }
  return (
    <button
      onClick={() => setEditing(true)}
      className="caps text-[14px] text-left hover:text-[color:var(--accent-gold)] transition"
      title="Clique para renomear"
    >
      {value}
    </button>
  );
}

// Menu ⋮ com ações destrutivas: arquivar (soft, ativo=false) e excluir (hard, exige nome digitado).
// Excluir só é permitido sem posições abertas (nenhuma moeda com ciclo_ativo). Preserva ordens_log/eventos_log.
function PortfolioMenu({ portfolio, moedas, onDone }: { portfolio: any; moedas: any[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onDoc() { setOpen(false); }
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  const hasOpenPositions = moedas.some((m) => m.ciclo_ativo);

  async function doArchive() {
    setOpen(false);
    if (!(await confirm({
      title: "Arquivar portfólio?",
      description: "O portfólio some do dashboard e o motor deixa de operá-lo. Histórico e ordens são preservados. Você pode reativar depois no banco.",
      confirmText: "Arquivar",
    }))) return;
    const { error } = await (supabase as any).from("portfolios").update({ ativo: false, kill_switch: true, kill_switch_motivo: "manual" }).eq("id", portfolio.id);
    if (error) { toast.error(error.message); return; }
    toast.success("Portfólio arquivado");
    onDone();
  }

  function askDelete() {
    setOpen(false);
    if (hasOpenPositions) {
      toast.error("Feche todas as posições antes de excluir.");
      return;
    }
    setTyped("");
    setDelOpen(true);
  }

  async function doDelete() {
    if (typed !== portfolio.nome) return;
    setBusy(true);
    try {
      // ordem: filhos primeiro, portfólio por último. ordens_log e eventos_log ficam órfãos (histórico).
      await (supabase as any).from("moedas_estado").delete().eq("portfolio_id", portfolio.id);
      await (supabase as any).from("moedas_config").delete().eq("portfolio_id", portfolio.id);
      const { error } = await (supabase as any).from("portfolios").delete().eq("id", portfolio.id);
      if (error) throw error;
      toast.success("Portfólio excluído");
      setDelOpen(false);
      onDone();
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao excluir");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="rounded-[8px] border border-[color:var(--border)] p-1.5 text-[color:var(--fg-secondary)] hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]"
        aria-label="Mais ações"
      >
        <MoreVertical size={16} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-40 w-52 overflow-hidden rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] shadow-lg">
          <button
            onClick={doArchive}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-[color:var(--foreground)] hover:bg-[color:var(--surface-muted)]"
          >
            <Archive size={13} /> Arquivar
          </button>
          <button
            onClick={askDelete}
            className="flex w-full items-center gap-2 border-t border-[color:var(--hairline)] px-3 py-2 text-left text-[12px] text-[color:var(--loss)] hover:bg-[color:var(--loss)]/10"
          >
            <Trash2 size={13} /> Excluir…
          </button>
        </div>
      )}

      {delOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setDelOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-[14px] border border-[color:var(--loss)]/40 bg-[color:var(--card)] p-5 space-y-3">
            <div className="flex items-center gap-2 text-[color:var(--loss)]">
              <Trash2 size={18} />
              <div className="font-display text-[15px]">Excluir portfólio</div>
            </div>
            <p className="text-[12px] text-[color:var(--fg-secondary)]">
              Isso apaga o portfólio e todas as configurações/estados de moedas. Ordens e eventos ficam preservados como histórico órfão. Não pode ser desfeito.
            </p>
            <div>
              <label className="text-[11px] text-[color:var(--fg-secondary)]">
                Para confirmar, digite o nome exato: <b className="text-[color:var(--loss)] mono">{portfolio.nome}</b>
              </label>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[13px]"
                autoFocus
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button onClick={() => setDelOpen(false)} className="flex-1 rounded-[8px] border border-[color:var(--border)] py-2 text-[12px]">Cancelar</button>
              <button
                onClick={doDelete}
                disabled={typed !== portfolio.nome || busy}
                className="flex-1 rounded-[8px] bg-[color:var(--loss)] py-2 text-[12px] text-white disabled:opacity-40"
              >
                {busy ? "Excluindo…" : "Excluir"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}




type Cred = { id: string; label: string; env: string; api_key_masked: string };

function ExecucaoCard({ p, patch }: { p: any; patch: (patch: Record<string, unknown>, optimistic?: Record<string, unknown>) => Promise<void> }) {
  const [creds, setCreds] = useState<Cred[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await (supabase as any).rpc("list_my_credentials");
      setCreds((data as Cred[]) ?? []);
    })();
  }, []);

  const modo = p.execucao_modo ?? "dry_run";
  const linked = creds.find((c) => c.id === p.credential_id);

  async function setCred(id: string) {
    const cred = creds.find((c) => c.id === id);
    // Sem credencial → dry_run. Credencial testnet anexada em dry_run → promove testnet.
    // Credencial mainnet → só vincula; promoção pra mainnet é manual (mainnet_ramp_guard bloqueia pulo direto).
    // Se já está num modo != dry_run, mantém o modo atual se casar com o env da cred; senão volta pra dry_run.
    let nextModo: string;
    if (!cred) nextModo = "dry_run";
    else if (modo === "dry_run") nextModo = cred.env === "testnet" ? "testnet" : "dry_run";
    else nextModo = modo === cred.env ? modo : "dry_run";

    // Pré-check universe HL: avisar antes se alguma moeda do portfólio não existe no env.
    if (cred && nextModo !== "dry_run") {
      try {
        const { data: cfgs } = await (supabase as any)
          .from("moedas_config").select("symbol").eq("portfolio_id", p.id);
        const symbols = Array.from(new Set(((cfgs as any[]) ?? []).map((c) => c.symbol)));
        if (symbols.length > 0) {
          const chk: any = await callEdge("hl-universe-check", { env: cred.env, symbols });
          if (chk?.faltantes?.length > 0) {
            const lista = chk.faltantes.join(", ");
            const sug = (chk.sugestoes ?? []).slice(0, 5).join(", ");
            toast.warning(`Pares ausentes na Hyperliquid ${cred.env}: ${lista}. Sugestões: ${sug}. Troque na página da moeda antes que o engine pause.`);
          }
        }
      } catch { /* preventivo — não bloqueia */ }
    }

    await patch(
      { credential_id: id || null, execucao_modo: nextModo },
      { credential_id: id || null, execucao_modo: nextModo },
    );
    // Smoke test da assinatura HL — só faz sentido se a credencial de fato vai operar
    // (não é dry_run). Silencioso; resultado é registrado em eventos_log.
    if (cred && nextModo !== "dry_run") {
      callEdge("hl-smoke-test", { portfolio_id: p.id })
        .then((r: any) => {
          if (r?.ok) toast.success(`Assinatura HL validada (${cred.env}).`);
          else if (!r?.skipped) toast.error(`Smoke test HL falhou — veja eventos_log.`);
        })
        .catch(() => toast.error("Smoke test HL não completou — veja eventos_log."));
    }
  }

  const [showMainnet, setShowMainnet] = useState(false);
  const [mainnetTyped, setMainnetTyped] = useState("");
  const [check1, setCheck1] = useState(false);
  const [check2, setCheck2] = useState(false);
  const [check3, setCheck3] = useState(false);
  async function promoverMainnet() {
    if (!linked || mainnetTyped !== "MAINNET" || !check1 || !check2 || !check3) return;
    try {
      await patch({ execucao_modo: "mainnet" });
      setShowMainnet(false);
      setMainnetTyped(""); setCheck1(false); setCheck2(false); setCheck3(false);
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao promover");
    }
  }

  const badgeClass =
    modo === "mainnet" ? "border-[color:var(--loss)]/50 text-[color:var(--loss)]"
      : modo === "testnet" ? "border-emerald-400/40 text-emerald-400"
        : "border-[color:var(--accent-gold)]/40 text-[color:var(--accent-gold)]";
  const modoLabel = modo === "mainnet" ? "mainnet · ao vivo" : modo === "testnet" ? "testnet · fake" : "simulação local";

  return (
    <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
      <div className="flex items-center justify-between">
        <div className="caps text-[12px]">execução <InfoTip text="Onde o motor manda as ordens. Simulação = nada sai daqui. Testnet = Hyperliquid fake, dinheiro fake. Mainnet = dinheiro real." /></div>
        <span className={`rounded-sm border px-2 py-0.5 caps text-[10px] ${badgeClass}`}>{modoLabel}</span>
      </div>

      <div className="mt-3 grid gap-1">
        <label className="text-[11px] text-[color:var(--fg-secondary)]">Credencial vinculada</label>
        <select
          value={p.credential_id ?? ""}
          onChange={(e) => setCred(e.target.value)}
          className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[13px]"
        >
          <option value="">— nenhuma (simulação) —</option>
          {creds.map((c) => (
            <option key={c.id} value={c.id}>{c.label} · {c.env} · {c.api_key_masked}</option>
          ))}
        </select>
        <p className="text-[11px]" style={{ color: "#8A8F9E" }}>
          Sem credencial → dry-run local. Ao anexar, cai automático em testnet.{" "}
          <Link to="/credenciais" className="text-[color:var(--accent-gold)] underline">Gerenciar chaves</Link>.
        </p>
        {linked && modo === "dry_run" && (
          <button
            onClick={async () => {
              try {
                await patch({ execucao_modo: "testnet" }, { execucao_modo: "testnet" });
                toast.success("API ativada — portfólio em testnet");
              } catch (e: any) {
                toast.error(e.message ?? "Falha ao ativar");
              }
            }}
            className="mt-2 rounded-[8px] border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-[12px] text-emerald-400 hover:bg-emerald-400/20"
          >
            Forçar ativação da API (ir para testnet)
          </button>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-[color:var(--hairline)] pt-3">
        <div className="min-w-0">
          <div className="text-[12px] text-[color:var(--foreground)] flex items-center">
            funding aware
            <InfoTip text="Adia abrir novo ciclo quando o funding rate está desfavorável e o próximo pagamento cai em menos de 30min. Em perpetuals, funding pode custar mais que o TP planejado." />
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: "#8A8F9E" }}>Ligado: pula abertura se |funding| &gt; 0,05% e faltar &lt;30min.</p>
        </div>
        <TrendSwitch value={p.funding_aware !== false} onChange={(v) => patch({ funding_aware: v })} />
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 border-t border-[color:var(--hairline)] pt-3">
        <div className="min-w-0">
          <div className="text-[12px] text-[color:var(--foreground)] flex items-center">
            kill switch
            <InfoTip text="Freio de emergência. Ligado, o motor não abre nenhum ciclo novo neste portfólio. Ciclos abertos seguem seu curso (TP/SL). Desligue quando quiser voltar." />
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: "#8A8F9E" }}>Não fecha posições — só congela novas aberturas.</p>
        </div>
        <TrendSwitch value={!!p.kill_switch} onChange={(v) => patch(v ? { kill_switch: true, kill_switch_motivo: "manual" } : { kill_switch: false, kill_switch_motivo: null, feed_ok_streak: 0, missing_price_streak: 0 })} />
      </div>

      {modo === "testnet" && linked && (
        <div className="mt-4 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--background)] p-3">
          <div className="text-[11px] leading-relaxed" style={{ color: "#8A8F9E" }}>
            Ao rodar dias em testnet sem erros, você pode promover para mainnet. Vai operar com dinheiro real e ordens reais na Hyperliquid.
          </div>
          <button
            onClick={() => setShowMainnet(true)}
            className="mt-2 w-full rounded-[8px] border border-[color:var(--loss)]/40 py-2 text-[12px] text-[color:var(--loss)] hover:bg-[color:var(--loss)]/10"
          >
            Promover para mainnet (dinheiro real)
          </button>
        </div>
      )}

      {showMainnet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setShowMainnet(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-[14px] border border-[color:var(--loss)]/40 bg-[color:var(--card)] p-5 space-y-3">
            <div className="flex items-center gap-2 text-[color:var(--loss)]">
              <AlertTriangle size={18} />
              <div className="font-display text-[15px]">Promover para MAINNET</div>
            </div>
            <p className="text-[12px] text-[color:var(--fg-secondary)]">
              A credencial <b>{linked?.label}</b> passará a enviar ordens com <b>dinheiro real</b> na Hyperliquid. Marque tudo abaixo e digite MAINNET para confirmar.
            </p>
            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input type="checkbox" checked={check1} onChange={(e) => setCheck1(e.target.checked)} className="mt-0.5" />
              <span>Rodei este portfólio pelo menos 3 dias em testnet sem erros graves nos logs.</span>
            </label>
            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input type="checkbox" checked={check2} onChange={(e) => setCheck2(e.target.checked)} className="mt-0.5" />
              <span>Sei que o capital deste portfólio ({formatUsd(Number(p.capital_usd))}) pode ser perdido no pior caso.</span>
            </label>
            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input type="checkbox" checked={check3} onChange={(e) => setCheck3(e.target.checked)} className="mt-0.5" />
              <span>Confirmei que a agent wallet Hyperliquid está com Trade habilitado e sem permissão de saque (Withdraw permanece na wallet dona).</span>
            </label>
            <div>
              <label className="text-[11px] text-[color:var(--fg-secondary)]">Digite <b className="text-[color:var(--loss)]">MAINNET</b> para confirmar:</label>
              <input
                value={mainnetTyped}
                onChange={(e) => setMainnetTyped(e.target.value)}
                className="mt-1 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[13px]"
                autoFocus
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button onClick={() => setShowMainnet(false)} className="flex-1 rounded-[8px] border border-[color:var(--border)] py-2 text-[12px]">Cancelar</button>
              <button
                onClick={promoverMainnet}
                disabled={mainnetTyped !== "MAINNET" || !check1 || !check2 || !check3}
                className="flex-1 rounded-[8px] bg-[color:var(--loss)] py-2 text-[12px] text-white disabled:opacity-40"
              >
                Promover
              </button>
            </div>
          </div>
        </div>
      )}
      {modo === "mainnet" && (
        <div className="mt-4 rounded-[10px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 p-3 text-[11px] text-[color:var(--loss)] flex items-start gap-2">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <div>
            Modo mainnet ativo. O motor manda ordens reais na Hyperliquid (base a mercado, TP/SL nativos reduce-only, camadas maker limit). Falha grave derruba automático para simulação.
            <button onClick={() => patch({ execucao_modo: "testnet" })} className="ml-2 underline">voltar para testnet</button>
          </div>
        </div>
      )}
    </section>
  );
}




function Stat({ label, value, tone, tip, suffix }: { label: string; value: string; tone: string; tip?: string; suffix?: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--background)] p-3">
      <div className="caps text-[9px] text-[color:var(--fg-secondary)] flex items-center">
        {label}
        {tip && <InfoTip text={tip} />}
      </div>
      <div className={`mono mt-1 text-lg font-medium flex items-baseline ${tone}`}>{value}{suffix}</div>
    </div>
  );
}

function MoedaCard({ m, portfolioId, livePrice, index, portfolio, cfg, est, estrategias = {}, onSaved }: { m: any; portfolioId: string; livePrice?: number; index: number; portfolio?: any; cfg?: any; est?: any; estrategias?: Record<string, Estrategia>; onSaved?: () => Promise<void> | void }) {
  const [anatOpen, setAnatOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const cascade = useCascade(index);
  const [busy, setBusy] = useState(false);
  async function toggle(field: "toggle_first_order" | "toggle_next_order", value: boolean) {
    setBusy(true);
    try { await callEdge("comando", { action: field, portfolio_id: portfolioId, symbol: m.symbol, value }); }
    catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  async function closeCoin() {
    if (!(await confirm({
      title: `Fechar ${m.symbol}?`,
      description: "Fecha a posição desta moeda agora.",
      confirmText: "Fechar",
      tone: "danger",
    }))) return;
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
  async function ajustarFirstEReiniciar(novo: number) {
    setBusy(true);
    try {
      const lado = m.lado_hint === "short" ? "short" : "long";
      const patch: any = lado === "short"
        ? { first_order_short_usd: novo }
        : { first_order_long_usd: novo };
      const { error } = await supabase.from("moedas_config").update(patch)
        .eq("portfolio_id", portfolioId).eq("symbol", m.symbol);
      if (error) throw error;
      await callEdge("comando", { action: "restart_moeda", portfolio_id: portfolioId, symbol: m.symbol });
      toast.success(`1ª ordem ajustada para $${novo.toFixed(2)} e moeda reiniciada`);
    } catch (e: any) { toast.error(e.message); }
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

  // Total de camadas: se ciclo ativo, usa a grade real do ciclo; senão deriva de est+max_so_override (mesma montarGrade do engine).
  const maxSoOverride = portfolio?.max_so_override != null ? Number(portfolio.max_so_override) : null;
  const maxSo = Array.isArray(m.grade) && m.grade.length > 0
    ? m.grade.length
    : (est ? camadasTotais(est, maxSoOverride) : 6);

  return (
    <div style={cascade.style}
      className={`${cascade.className} rounded-[12px] border border-[color:var(--border)] bg-[color:var(--card)] p-4 transition hover:border-[color:var(--border-strong)]`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Link to="/portfolio/$id/coin/$symbol" params={{ id: portfolioId, symbol: m.symbol }}
              className="mono text-sm underline-offset-4 hover:underline">
              {m.symbol}
            </Link>
            {m.lado_hint && m.lado_hint !== "auto" && (
              <span className="caps rounded-sm border border-[color:var(--border)] px-1.5 py-0.5 text-[9px] text-[color:var(--fg-secondary)] inline-flex items-center gap-1">
                {m.lado_hint}
                <span className="mono text-[color:var(--accent-gold)]">
                  ${m.lado_hint === "short" ? Number(cfg?.first_order_short_usd ?? 4).toFixed(2) : Number(cfg?.first_order_long_usd ?? 4).toFixed(2)}
                </span>
              </span>
            )}
            {m.recuperacao_ativa && (
              <span className="caps rounded-sm border border-[color:var(--accent-gold)]/60 bg-[color:var(--accent-gold-soft)] px-1.5 py-0.5 text-[9px] text-[color:var(--accent-gold)] inline-flex items-center">
                recuperação 2×
                <InfoTip text="Dobrar 1ª ordem em efeito após um stop. Normaliza no próximo TP." />
              </span>
            )}
            {m.pausada && (
              <span className="caps rounded-sm border border-[color:var(--accent-gold)]/40 px-1.5 py-0.5 text-[9px] text-[color:var(--accent-gold)] inline-flex items-center">
                paused
                <InfoTip text="Moeda pausada por erro. Veja a mensagem abaixo e toque em Restart depois de resolver." />
              </span>
            )}
            {m.ciclo_ativo && (
              <span className={`caps rounded-sm border px-1.5 py-0.5 text-[9px] inline-flex items-center gap-1 ${m.lado === "short" ? "border-[color:var(--info)]/40 text-[color:var(--info)]" : "border-[color:var(--profit)]/40 text-[color:var(--profit)]"}`}>
                {m.lado}
                <span className="mono text-[color:var(--foreground)]">
                  ${m.lado === "short" ? Number(cfg?.first_order_short_usd ?? 4).toFixed(2) : Number(cfg?.first_order_long_usd ?? 4).toFixed(2)}
                </span>
              </span>
            )}
          </div>

          <div className="mono mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[color:var(--fg-secondary)]">
            {m.ciclo_ativo ? (
              <>
                <span>avg {Number(m.preco_medio).toFixed(4)}</span>
                <span>px {price?.toFixed(4) ?? "—"}</span>
              </>
            ) : (
              <span className="text-[color:var(--fg-muted)]">
                {m.lado_hint === "short"
                  ? "Aguardando ponto de entrada (RSI ainda não subiu o bastante para vender)."
                  : "Aguardando ponto de entrada (RSI alto demais para comprar agora)."}
              </span>
            )}
            <span>tp {m.ciclos}</span>
            <span>sl {m.stops}</span>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <div className="text-right">
            {pnlUsd != null && (
              <div className={`mono text-sm font-medium ${pnlColor(pnlUsd)}`}>{formatUsd(pnlUsd)}</div>
            )}
            {pnlPct != null && (
              <div className={`mono text-[10px] ${pnlColor(pnlUsd)}`}>{pnlPct.toFixed(2)}%</div>
            )}
          </div>
          <button type="button" onClick={() => setConfigOpen(true)}
            title="Configurar moeda (1ª ordem, estratégia, alavancagem, SL, dobrar)"
            aria-label={`Configurar ${m.symbol}`}
            className="shrink-0 inline-flex items-center gap-1 rounded-[6px] border border-[color:var(--border)] px-2 py-1 caps text-[9px] text-[color:var(--fg-secondary)] transition hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]">
            <Settings size={11} />
            config
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <LayerBars used={m.so_usadas ?? 0} total={maxSo} />
          <span className="mono text-[10px] text-[color:var(--fg-muted)] inline-flex items-center">
            {m.so_usadas ?? 0}/{maxSo} so
            <InfoTip text={`Camadas usadas neste ciclo. ${m.so_usadas ?? 0}/${maxSo} = o preço andou contra e o robô reforçou ${m.so_usadas ?? 0} vez${(m.so_usadas ?? 0) === 1 ? "" : "es"} para melhorar o preço médio.`} />
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[10px]">
          <span className="caps text-[9px] text-[color:var(--fg-muted)]">lucro moeda</span>
          <span className={`mono ${pnlColor(m.lucro_moeda)}`}>{formatUsd(m.lucro_moeda)}</span>
          <FakeChip modo={portfolio?.execucao_modo} />
        </div>
      </div>

      {m.pausada ? (
        <div className="mt-3 space-y-2">
          <div className="rounded-[8px] border border-[color:var(--accent-gold)]/30 bg-[color:var(--accent-gold-soft)] p-2 text-[11px] text-[color:var(--accent-gold)]">
            <div className="whitespace-pre-line">{humanizeErro(m.erro)}</div>
            {m.erro && <div className="mt-1 text-[10px] opacity-70 mono">{m.erro.replace(/\s*\[suggest_first_usd=[\d.]+\]/, "")}</div>}
          </div>
          {(() => {
            const sug = parseSuggestFirstUsd(m.erro);
            return sug ? (
              <button onClick={() => ajustarFirstEReiniciar(sug)} disabled={busy}
                className="w-full rounded-[8px] border border-[color:var(--accent-gold)]/60 bg-[color:var(--accent-gold-soft)] py-1.5 caps text-[10px] text-[color:var(--accent-gold)] transition hover:bg-[color:var(--accent-gold)]/10 disabled:opacity-50">
                ajustar 1ª ordem para ${sug.toFixed(2)} e reiniciar
              </button>
            ) : null;
          })()}
          <button onClick={restart} disabled={busy} className="w-full rounded-[8px] border border-[color:var(--border)] py-1.5 caps text-[10px] text-[color:var(--foreground)] transition hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)] disabled:opacity-50">reiniciar</button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Toggle label="first" value={m.first_order} onChange={(v) => toggle("toggle_first_order", v)} disabled={busy}
            tip="Se OFF, o robô não abre novos ciclos nesta moeda. Ciclo em andamento continua." />
          <Toggle label="next" value={m.next_order} onChange={(v) => toggle("toggle_next_order", v)} disabled={busy}
            tip="Se OFF, o robô não abre novas camadas no ciclo atual, mas mantém TP e SL." />
          {m.ciclo_ativo && (
            <button onClick={closeCoin} disabled={busy}
              className="ml-auto rounded-[6px] border border-[color:var(--loss)]/40 px-2.5 py-1 caps text-[9px] text-[color:var(--loss)] transition hover:bg-[color:var(--loss)]/10">
              close
            </button>
          )}
        </div>
      )}

      {cfg && est && portfolio && (() => {
        const first = Math.max(Number(cfg.first_order_long_usd) || 0, Number(cfg.first_order_short_usd) || 0) || 1;
        const banca = Number(portfolio.capital_usd ?? 0) || first * 20;
        const hedge = false; // Anatomia por CARD é de um único lado; passar hedge=true dobraria em cada card e o total apareceria 2×.
        const a = anatomiaLucro(first, est, 1, banca, hedge);
        const fmt = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
        return (
          <div className="mt-3 border-t border-[color:var(--hairline)] pt-2">
            <button onClick={() => setAnatOpen((o) => !o)}
              className="flex w-full items-center justify-between caps text-[9px] text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]">
              <span>anatomia do lucro</span>
              <span className="inline-flex items-center gap-1.5">
                <span className={`mono ${a.resultado >= 0 ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}`}>
                  {a.resultado >= 0 ? "+" : ""}{fmt(a.resultado)}/mês
                </span>
                <ChevronDown size={11} className={`transition ${anatOpen ? "rotate-180" : ""}`} />
              </span>
            </button>
            {anatOpen && (
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
                <span className="text-[color:var(--fg-muted)]">tp direto</span>
                <span className="mono text-right">{fmt(a.tp_direto_usd)}</span>
                <span className="text-[color:var(--fg-muted)]">tp c/ camadas</span>
                <span className="mono text-right">{fmt(a.tp_camadas_min)}–{fmt(a.tp_camadas_max)}</span>
                <span className="text-[color:var(--fg-muted)]">perda por stop</span>
                <span className="mono text-right text-[color:var(--loss)]">−{fmt(a.stop_usd)}</span>
                <span className="text-[color:var(--fg-muted)]">ciclos/mês</span>
                <span className="mono text-right">{Math.round(a.ciclos_mes)}</span>
                <span className="text-[color:var(--fg-muted)]">taxas/mês</span>
                <span className="mono text-right text-[color:var(--fg-secondary)]">−{fmt(a.taxas)}</span>
                <span className="text-[color:var(--fg-muted)]">% da banca</span>
                <span className={`mono text-right ${a.resultado >= 0 ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}`}>
                  {a.resultado_pct_banca >= 0 ? "+" : ""}{a.resultado_pct_banca.toFixed(2)}%
                </span>
              </div>
            )}
          </div>
        );
      })()}

      {configOpen && (
        <CoinConfigModal
          portfolioId={portfolioId}
          symbol={m.symbol}
          cfg={cfg}
          portfolio={portfolio}
          estrategias={Object.values(estrategias)}
          onClose={() => setConfigOpen(false)}
          onSaved={async () => {
            await onSaved?.();
            setConfigOpen(false);
          }}
        />
      )}
    </div>
  );
}

function CoinConfigModal({ portfolioId, symbol, cfg, portfolio, estrategias, onClose, onSaved }: { portfolioId: string; symbol: string; cfg?: Partial<MoedaConfig> | null; portfolio?: any; estrategias: Estrategia[]; onClose: () => void; onSaved: () => Promise<void> | void }) {
  const firstStrategy = cfg?.estrategia ?? estrategias[0]?.estrategia ?? "ai";
  const [draft, setDraft] = useState<MoedaConfig>({
    portfolio_id: portfolioId,
    symbol,
    posicao: (cfg?.posicao as MoedaConfig["posicao"]) ?? "long+short",
    estrategia: firstStrategy,
    first_order_long_usd: Number(cfg?.first_order_long_usd ?? 4),
    first_order_short_usd: Number(cfg?.first_order_short_usd ?? 4),
    alavancagem: Number(cfg?.alavancagem ?? 2),
    sl_usd: cfg?.sl_usd == null ? null : Number(cfg.sl_usd),
    dobrar_long: !!cfg?.dobrar_long,
    dobrar_short: !!cfg?.dobrar_short,
  });
  const [saving, setSaving] = useState(false);
  const est = estrategias.find((e) => e.estrategia === draft.estrategia) ?? estrategias[0];
  const maxSoOverride = portfolio?.max_so_override != null ? Number(portfolio.max_so_override) : null;
  const orc = est ? orcamentoMoeda(draft, est, maxSoOverride) : 0;
  const slT = slTone(draft.sl_usd, orc);
  const liqPct = liquidacaoPct(draft.alavancagem);

  function upd<K extends keyof MoedaConfig>(k: K, v: MoedaConfig[K]) {
    setDraft((d) => ({ ...d, [k]: v }));
  }

  async function salvar() {
    if (!est) return;
    setSaving(true);
    try {
      const payload = {
        portfolio_id: portfolioId,
        symbol,
        posicao: draft.posicao,
        estrategia: draft.estrategia,
        first_order_long_usd: draft.first_order_long_usd,
        first_order_short_usd: draft.first_order_short_usd,
        alavancagem: draft.alavancagem,
        sl_usd: draft.sl_usd,
        dobrar_long: draft.dobrar_long,
        dobrar_short: draft.dobrar_short,
      };
      const { error } = await supabase.from("moedas_config").upsert(payload, { onConflict: "portfolio_id,symbol" });
      if (error) throw error;
      toast.success(`${symbol} salvo`);
      await onSaved();
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao salvar moeda");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mono text-lg">{symbol}</div>
            <div className="caps mt-1 text-[10px] text-[color:var(--fg-secondary)]">configuração da moeda</div>
          </div>
          <button onClick={onClose} className="rounded-[8px] border border-[color:var(--border)] p-1.5 text-[color:var(--fg-secondary)] hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]" aria-label="Fechar configuração">
            <X size={15} />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <CoinModalBlock title="posição">
            <CoinSegmented
              options={[
                { key: "long+short", label: "Long e Short" },
                { key: "long", label: "Só Long" },
                { key: "short", label: "Só Short" },
              ]}
              value={draft.posicao}
              onChange={(v) => upd("posicao", v as MoedaConfig["posicao"])}
            />
          </CoinModalBlock>

          <CoinModalBlock title="estratégia">
            <div className="grid gap-2">
              {estrategias.map((e) => {
                const sel = draft.estrategia === e.estrategia;
                return (
                  <button key={e.estrategia} onClick={() => upd("estrategia", e.estrategia)}
                    className={`flex items-center justify-between rounded-[10px] border px-3 py-2 text-left transition ${sel ? "border-[color:var(--accent-gold)] bg-[color:var(--accent-gold-soft)]" : "border-[color:var(--border)] hover:border-[color:var(--border-strong)]"}`}>
                    <div>
                      <div className="caps text-[11px]">{e.label}</div>
                      <div className="mono mt-0.5 text-[10px] text-[color:var(--fg-secondary)]">{e.camadas} camadas · tp {e.tp_pct}% · {e.lados}</div>
                    </div>
                    {sel && <span className="h-2 w-2 rounded-full bg-[color:var(--accent-gold)]" />}
                  </button>
                );
              })}
            </div>
          </CoinModalBlock>

          <CoinModalBlock title="1ª ordem">
            <CoinModalRow label="LONG (USDT)" disabled={draft.posicao === "short"}>
              <CoinNumberInput value={draft.first_order_long_usd} step={0.5} min={1} onChange={(v) => upd("first_order_long_usd", v)} />
            </CoinModalRow>
            <CoinModalRow label="SHORT (USDT)" disabled={draft.posicao === "long"}>
              <CoinNumberInput value={draft.first_order_short_usd} step={0.5} min={1} onChange={(v) => upd("first_order_short_usd", v)} />
            </CoinModalRow>
          </CoinModalBlock>

          <CoinModalBlock title="alavancagem">
            <div className="flex flex-wrap items-center gap-3">
              <CoinStepper value={draft.alavancagem} min={1} max={10} onChange={(v) => upd("alavancagem", v)} />
              <span className="mono text-[11px] text-[color:var(--fg-secondary)]">liq. ≈ {liqPct.toFixed(1)}%</span>
            </div>
          </CoinModalBlock>

          <CoinModalBlock title="stop loss">
            <div className="flex flex-wrap items-center gap-3">
              <CoinNumberInput value={draft.sl_usd ?? 0} step={1} min={0} onChange={(v) => upd("sl_usd", v > 0 ? v : null)} />
              <CoinSlIndicator tone={slT} slUsd={draft.sl_usd} orc={orc} />
            </div>
          </CoinModalBlock>

          <CoinModalBlock title="dobrar 1ª ordem">
            <CoinModalRow label="LONG" disabled={draft.posicao === "short"}>
              <CoinPillSwitch value={draft.dobrar_long} onChange={(v) => upd("dobrar_long", v)} />
            </CoinModalRow>
            <CoinModalRow label="SHORT" disabled={draft.posicao === "long"}>
              <CoinPillSwitch value={draft.dobrar_short} onChange={(v) => upd("dobrar_short", v)} />
            </CoinModalRow>
          </CoinModalBlock>

          {est && (
            <CoinModalBlock title="orçamento de pior caso">
              <div className="flex items-baseline justify-between">
                <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{draft.posicao}</span>
                <span className="mono text-xl">${orc.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
              </div>
              {draft.posicao !== "short" && <div className="mono mt-1 text-[10px] text-[color:var(--fg-muted)]">long: ${gradeTotalUsd(draft.first_order_long_usd, est, draft.dobrar_long, maxSoOverride).toFixed(2)}</div>}
              {draft.posicao !== "long" && <div className="mono text-[10px] text-[color:var(--fg-muted)]">short: ${gradeTotalUsd(draft.first_order_short_usd, est, draft.dobrar_short, maxSoOverride).toFixed(2)}</div>}
            </CoinModalBlock>
          )}
        </div>

        <div className="mt-5 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-[10px] border border-[color:var(--border)] py-2 text-[12px] text-[color:var(--fg-secondary)] hover:border-[color:var(--border-strong)]">Cancelar</button>
          <button onClick={salvar} disabled={saving || !est} className="flex-1 rounded-[10px] bg-[color:var(--accent-gold)] py-2 font-display text-[12px] text-[color:var(--gold-ink)] hover:bg-[color:var(--accent-gold-hover)] disabled:opacity-40">
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CoinModalBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[10px] border border-[color:var(--border)] bg-[color:var(--background)] p-3">
      <h3 className="caps text-[11px]">{title}</h3>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  );
}

function CoinModalRow({ label, children, disabled }: { label: string; children: React.ReactNode; disabled?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 border-b border-[color:var(--hairline)] py-2 last:border-0 ${disabled ? "pointer-events-none opacity-40" : ""}`}>
      <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{label}</span>
      <div>{children}</div>
    </div>
  );
}

function CoinSegmented({ options, value, onChange }: { options: { key: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1.5 rounded-[10px] border border-[color:var(--border)] p-1">
      {options.map((o) => {
        const sel = value === o.key;
        return (
          <button key={o.key} onClick={() => onChange(o.key)} className={`rounded-[7px] py-2 caps text-[10px] transition ${sel ? "bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)]" : "text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function CoinNumberInput({ value, onChange, step = 1, min = 0 }: { value: number; onChange: (v: number) => void; step?: number; min?: number }) {
  return (
    <input type="number" value={value} step={step} min={min} onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      className="mono w-28 rounded-[8px] border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-1.5 text-right text-sm outline-none focus:border-[color:var(--accent-gold)]" />
  );
}

function CoinStepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="inline-flex items-center rounded-[10px] border border-[color:var(--border)]">
      <button onClick={() => onChange(Math.max(min, value - 1))} className="px-3 py-1.5 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">−</button>
      <span className="mono w-12 text-center text-sm">{value}x</span>
      <button onClick={() => onChange(Math.min(max, value + 1))} className="px-3 py-1.5 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">+</button>
    </div>
  );
}

function CoinPillSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)} className={`relative h-6 w-11 rounded-full transition ${value ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--surface-muted)]"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-[color:var(--background)] transition-all ${value ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function CoinSlIndicator({ tone, slUsd, orc }: { tone: "safe" | "warn" | "danger" | "empty"; slUsd: number | null; orc: number }) {
  const color = tone === "safe" ? "var(--profit)" : tone === "warn" ? "var(--accent-gold)" : tone === "danger" ? "var(--loss)" : "var(--fg-muted)";
  const ratio = slUsd && orc > 0 ? (slUsd / orc).toFixed(2) : "—";
  const label = tone === "safe" ? "seguro" : tone === "warn" ? "amplo" : tone === "danger" ? "excessivo" : "definir";
  return (
    <div className="flex items-center gap-1.5">
      <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      <span className="caps text-[10px]" style={{ color }}>{label}</span>
      <span className="mono text-[10px] text-[color:var(--fg-muted)]">{ratio}× grade</span>
    </div>
  );
}

function parseSuggestFirstUsd(err?: string | null): number | null {
  if (!err) return null;
  const m = err.match(/\[suggest_first_usd=([\d.]+)\]/);
  return m ? Number(m[1]) : null;
}

function humanizeErro(err?: string | null): string {
  if (!err) return "Moeda pausada.";
  const s = err.toLowerCase();
  const sugerido = parseSuggestFirstUsd(err);
  // AUTH primeiro — a mensagem da Bitget pode conter "leverage" mesmo sendo erro de credencial.
  if (s.includes("auth_error") || s.includes("apikey") || s.includes("api key") || s.includes("api-key") ||
      s.includes("password is incorrect") || s.includes("signature") || s.includes("permission denied") ||
      s.includes("invalid api")) {
    return "Credencial da Bitget rejeitada. NÃO precisa esperar — assim que corrigir a chave e tocar em Reiniciar, o robô volta na hora (segundos). Faça isto agora:\n" +
      "1) Abra Configurações → Credenciais e confira que API Key, API Secret e Passphrase batem exatamente com as da Bitget (sem espaços);\n" +
      "2) Na Bitget, confirme que a chave tem permissão de Trade em Futuros/USDT-M e que o IP não está restrito;\n" +
      "3) Confira se o modo do portfólio (testnet/mainnet) bate com o ambiente da chave;\n" +
      "4) Salve a credencial novamente e toque em Reiniciar aqui — a moeda destrava imediatamente.\n" +
      "(As 24h só se aplicam quando o portfólio bate a Perda Máxima do Dia, não é o seu caso.)";
  }
  if (s.includes("tp_below_floor")) return "TP abaixo do piso de custos (0.15% = 2× taker+maker ida/volta). Aumente o TP da estratégia e reinicie.";
  if (s.includes("insufficient") || s.includes("balance")) return "Saldo insuficiente na carteira de futuros da Bitget. Deposite USDT em Futuros (USDT-M) ou reduza a 1ª ordem no card, e depois toque em Reiniciar.";
  if ((s.includes("min") && s.includes("order")) || s.includes("minnotional") || s.includes("minorderqty")) {
    return sugerido
      ? `A 1ª ordem atual ficou abaixo do mínimo da Bitget para esta moeda. Aumente para ao menos $${sugerido.toFixed(2)} e reinicie (use o botão dourado abaixo).`
      : "Ordem abaixo do mínimo da Bitget para esta moeda. Aumente a 1ª ordem em USDT no card e reinicie.";
  }
  if (s.includes("leverage")) return "Alavancagem rejeitada pela Bitget. Reduza a alavancagem no card da moeda (tente metade do valor atual) e toque em Reiniciar.";
  if (s.includes("timeout") || s.includes("network")) return "A Bitget demorou para responder (rede instável). Aguarde 10s e toque em Reiniciar. Se persistir, verifique sua conexão.";
  if (s.includes("symbol") && s.includes("not") ) return "Este símbolo não está disponível no ambiente atual da Bitget (testnet/mainnet). Troque de moeda ou de ambiente.";
  return "Erro ao operar esta moeda — veja a mensagem técnica abaixo e ajuste antes de reiniciar.";
}

function Toggle({ label, value, onChange, disabled, tip }: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; tip?: string }) {
  return (
    <span className="inline-flex items-center">
      <button onClick={() => onChange(!value)} disabled={disabled}
        className={`flex items-center gap-1.5 rounded-[6px] border px-2 py-1 caps text-[9px] transition ${
          value ? "border-[color:var(--accent-gold)]/60 bg-[color:var(--accent-gold-soft)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"
        } disabled:opacity-50`}>
        <span className={`h-1.5 w-1.5 rounded-full ${value ? "bg-[color:var(--accent-gold)] gold-glow" : "bg-[color:var(--fg-muted)]"}`} />
        {label}
      </button>
      {tip && <InfoTip text={tip} />}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Metas & proteções — em linguagem de gente. Aqui o usuário define quanto de
// lucro quer "guardar" e vê, escrito, o que acontece quando a meta bate e como
// o robô volta a operar depois.
// ---------------------------------------------------------------------------
function MetasCard({
  p, capital, equityNow, onPatch,
}: {
  p: any; capital: number; equityNow: number;
  onPatch: (patch: Record<string, unknown>, optimistic?: Record<string, unknown>) => Promise<void>;
}) {
  const metaAtual = Number(p.profit_guard_transfer_at_usd ?? capital * 1.3);
  const cutAtual = Number(p.equity_guard_cut_loss_usd ?? capital * 0.7);
  const [open, setOpen] = useState(false);
  const [ganho, setGanho] = useState(String(Math.max(0, metaAtual - capital).toFixed(0)));
  const [cut, setCut] = useState(String(Math.max(0, capital - cutAtual).toFixed(0)));
  const [saving, setSaving] = useState(false);

  const ganhoNum = Number(ganho) || 0;
  const cutNum = Number(cut) || 0;
  const novaMeta = capital + ganhoNum;
  const novoCut = capital - cutNum;
  const falta = novaMeta - equityNow;
  const batida = !!p.profit_guard_hit_at;
  const reservado = Number(p.lucro_protegido_usd ?? 0);

  async function salvar() {
    if (ganhoNum <= 0) { toast.error("A meta de lucro precisa ser maior que zero."); return; }
    if (cutNum <= 0 || novoCut >= capital) { toast.error("O limite de perda precisa ser maior que zero e menor que o capital."); return; }
    setSaving(true);
    try {
      await onPatch({
        profit_guard_transfer_at_usd: novaMeta,
        equity_guard_cut_loss_usd: novoCut,
      });
      toast.success(`Meta salva: guardar $${ganhoNum.toFixed(0)} de lucro.`);
    } finally { setSaving(false); }
  }

  async function rearmar() {
    setSaving(true);
    try {
      // A reserva NÃO é apagada aqui — ela é o seu dinheiro guardado.
      await onPatch({ profit_guard_hit_at: null, pausado_ate: null });
      toast.success("Meta rearmada — o robô volta a mirar o próximo lucro.");
    } finally { setSaving(false); }
  }

  async function zerarReserva() {
    setSaving(true);
    try {
      await onPatch({ lucro_protegido_usd: 0 });
      toast.success("Reserva baixada — marcada como sacada.");
    } finally { setSaving(false); }
  }


  return (
    <div className="mt-4 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--surface-muted)]/40 p-3">
      <button
        type="button" onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="caps text-[10px] text-[color:var(--fg-secondary)]">meta de lucro · quanto guardar</span>
        <span className="mono text-[11px] text-[color:var(--accent-gold)]">
          +${Math.max(0, metaAtual - capital).toFixed(0)} {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-[11.5px] leading-relaxed text-[color:var(--fg-secondary)]">
            Escolha <b>quanto de lucro</b> você quer alcançar. Quando o robô chegar lá, ele <b>separa o lucro já
            realizado numa reserva</b> — esse dinheiro sai da mesa: o robô não usa mais nele para calcular ordem
            nenhuma e continua operando só com o capital original. Ele também <b>para de abrir novos ciclos por
            24h</b> (as posições já abertas seguem até bater TP ou stop). O <b>saque é manual na exchange</b> — o
            robô não tem permissão de retirar dinheiro, por segurança. Depois de sacar, toque em <b>“já saquei”</b>
            para baixar a reserva, e em <b>“rearmar meta”</b> para ele voltar a mirar o próximo lucro.
          </p>

          {reservado > 0 && (
            <div className="rounded-[8px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold)]/10 px-3 py-2">
              <div className="caps text-[9px] text-[color:var(--fg-muted)]">guardado · disponível para saque</div>
              <div className="mono text-[16px] text-[color:var(--accent-gold)]">${reservado.toFixed(2)}</div>
              <div className="text-[10.5px] text-[color:var(--fg-secondary)]">
                fora da mesa de operação — saque na exchange quando quiser
              </div>
            </div>
          )}




          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="caps text-[9px] text-[color:var(--fg-muted)]">guardar quando lucrar (US$)</span>
              <input
                type="number" min={1} step={1} value={ganho} onChange={(e) => setGanho(e.target.value)}
                className="mono mt-1 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)]"
              />
            </label>
            <label className="block">
              <span className="caps text-[9px] text-[color:var(--fg-muted)]">parar tudo se perder (US$)</span>
              <input
                type="number" min={1} step={1} value={cut} onChange={(e) => setCut(e.target.value)}
                className="mono mt-1 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)]"
              />
            </label>
          </div>

          <div className="mono text-[10.5px] text-[color:var(--fg-muted)]">
            capital ${capital.toFixed(0)} · meta de saída ${novaMeta.toFixed(0)} · corte em ${novoCut.toFixed(0)}
            {" · "}
            {batida
              ? "meta já batida — rearme para valer de novo"
              : falta > 0 ? `faltam $${falta.toFixed(2)} para bater` : "meta já alcançada no equity atual"}
          </div>

          <div className="flex gap-2">
            <button
              type="button" onClick={salvar} disabled={saving}
              className="flex-1 rounded-[8px] bg-[color:var(--accent-gold)] py-2 text-[11px] caps text-[color:var(--gold-ink)] disabled:opacity-40"
            >
              {saving ? "salvando…" : "salvar meta"}
            </button>
            {batida && (
              <button
                type="button" onClick={rearmar} disabled={saving}
                className="rounded-[8px] border border-[color:var(--border)] px-3 py-2 text-[11px] caps text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)] disabled:opacity-40"
              >
                rearmar meta
              </button>
            )}
            {reservado > 0 && (
              <button
                type="button" onClick={zerarReserva} disabled={saving}
                className="rounded-[8px] border border-[color:var(--border)] px-3 py-2 text-[11px] caps text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)] disabled:opacity-40"
              >
                já saquei
              </button>
            )}

          </div>
        </div>
      )}
    </div>
  );
}
