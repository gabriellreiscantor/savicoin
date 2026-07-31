import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor } from "@/lib/modos";
import { piorCasoMargemMoeda, piorCasoMargemPortfolio } from "@/lib/estrategias";
import { InfoTip } from "@/lib/glossary";
import { ExecBadge, isReal } from "@/components/ExecBadge";
import { AlertTriangle, TrendingUp, TrendingDown, Sparkles, Target, Activity, ChevronRight, Download, Trophy, Wallet } from "lucide-react";
import { gerarPdfRelatorio } from "@/lib/pdf-relatorio";

export const Route = createFileRoute("/_authenticated/relatorios")({
  ssr: false,
  component: RelatoriosPage,
});

type Portfolio = {
  id: string; nome: string; modo: string; capital_usd: number;
  execucao_modo?: string | null; ativo: boolean; parado: boolean;
  lucro_acumulado: number; perda_dia: number; hedge_mode?: boolean;
  max_so_override?: number | null; filtro_tendencia_ativo?: boolean;
  equity_guard_cut_loss_usd?: number | null;
  profit_guard_transfer_at_usd?: number | null;
  profit_guard_hit_at?: string | null;
  lucro_protegido_usd?: number | null;
  kill_switch?: boolean;
  created_at: string;
};
type Ordem = { id: string; portfolio_id: string; pnl_usd: number | null; created_at: string; tipo: string; symbol: string };
type Estado = {
  portfolio_id: string; symbol: string; pausada: boolean; erro: string | null;
  ciclo_ativo: boolean; lado: string | null; preco_medio: number | null; qtd_total: number | null;
  so_usadas: number | null;
};
type Snap = { portfolio_id: string; symbol: string; price: number | null };

type Rec = { level: "critico" | "atencao" | "otimizar" | "ok"; texto: string };

function RelatoriosPage() {
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const [ordens, setOrdens] = useState<Ordem[]>([]);
  const [estados, setEstados] = useState<Estado[]>([]);
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [cfgs, setCfgs] = useState<Record<string, any[]>>({});
  const [estrategias, setEstrategias] = useState<Record<string, any>>({});
  const [closedOrdersCount, setClosedOrdersCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<"real" | "fake" | "tudo">("real");
  const navigate = useNavigate();

  useEffect(() => {
    (async () => {
      const [{ data: pd }, { data: od }, { data: sd }, { data: cd }, { data: st }, { data: tk }, { count: oc }] = await Promise.all([
        // is_lab=false: portfólios de laboratório têm relatório próprio na aba LAB.
        supabase.from("portfolios").select("*").eq("ativo", true).eq("is_lab", false).is("archived_at", null).order("created_at", { ascending: false }),

        supabase.from("ordens_log").select("id, portfolio_id, pnl_usd, created_at, tipo, symbol").order("created_at", { ascending: false }).limit(2000),
        supabase.from("moedas_estado").select("portfolio_id, symbol, pausada, erro, ciclo_ativo, lado, preco_medio, qtd_total, so_usadas"),
        supabase.from("moedas_config").select("portfolio_id, symbol, estrategia, first_order_long_usd, first_order_short_usd, dobrar_long, dobrar_short, posicao, alavancagem"),
        supabase.from("config_estrategias").select("*"),
        supabase.from("tick_snapshot").select("portfolio_id, symbol, price"),
        supabase.from("ordens_log").select("*", { count: 'exact', head: true }).or('tipo.eq.tp,tipo.eq.stop,tipo.eq.flatten_manual,tipo.eq.flatten_feed_morto'),
      ]);
      setClosedOrdersCount(oc ?? 0);
      setPortfolios((pd ?? []) as Portfolio[]);
      setOrdens((od ?? []) as Ordem[]);
      setEstados((sd ?? []) as Estado[]);
      setSnaps((tk ?? []) as Snap[]);
      const grouped: Record<string, any[]> = {};
      for (const c of (cd ?? []) as any[]) (grouped[c.portfolio_id] ||= []).push(c);
      setCfgs(grouped);
      const em: Record<string, any> = {};
      for (const e of (st ?? []) as any[]) em[e.estrategia] = e;
      setEstrategias(em);
      setLoading(false);
    })();
  }, []);


  // Separa REAL (mainnet) × FAKE (dry_run + testnet). Padrão: real — não misturar taxas.
  const portfoliosView = useMemo(() => {
    if (scope === "tudo") return portfolios;
    if (scope === "real") return portfolios.filter((p) => isReal(p.execucao_modo));
    return portfolios.filter((p) => !isReal(p.execucao_modo));
  }, [portfolios, scope]);
  const scopeIds = useMemo(() => new Set(portfoliosView.map((p) => p.id)), [portfoliosView]);
  const ordensView = useMemo(() => ordens.filter((o) => scopeIds.has(o.portfolio_id)), [ordens, scopeIds]);

  const globalStats = useMemo(() => {
    const closed = ordensView.filter((o) => o.pnl_usd != null && (o.tipo === "tp" || o.tipo === "stop" || o.tipo === "flatten_manual" || o.tipo === "flatten_feed_morto"));
    const wins = closed.filter((o) => Number(o.pnl_usd) > 0);
    const losses = closed.filter((o) => Number(o.pnl_usd) < 0);
    const grossWin = wins.reduce((a, o) => a + Number(o.pnl_usd), 0);
    const grossLoss = Math.abs(losses.reduce((a, o) => a + Number(o.pnl_usd), 0));
    const now = Date.now();
    const last7d = ordensView.filter((o) => o.pnl_usd != null && now - new Date(o.created_at).getTime() < 7 * 86400000);
    const pnl7d = last7d.reduce((a, o) => a + Number(o.pnl_usd), 0);
    const dailyAvg = pnl7d / 7;
    return {
      total: closed.length,
      wins: wins.length,
      losses: losses.length,
      winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
      grossWin, grossLoss,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
      dailyAvg,
      proj30: dailyAvg * 30,
      proj365: dailyAvg * 365,
    };
  }, [ordensView]);

  const perPortfolio = useMemo(() => {
    return portfoliosView.map((p) => {
      const os = ordensView.filter((o) => o.portfolio_id === p.id);
      const closed = os.filter((o) => o.pnl_usd != null && (o.tipo === "tp" || o.tipo === "stop" || o.tipo === "flatten_manual" || o.tipo === "flatten_feed_morto"));
      const wins = closed.filter((o) => Number(o.pnl_usd) > 0);
      const losses = closed.filter((o) => Number(o.pnl_usd) < 0);
      const grossW = wins.reduce((a, o) => a + Number(o.pnl_usd), 0);
      const grossL = Math.abs(losses.reduce((a, o) => a + Number(o.pnl_usd), 0));
      const winRate = closed.length ? (wins.length / closed.length) * 100 : 0;
      const pf = grossL > 0 ? grossW / grossL : grossW > 0 ? Infinity : 0;
      const ests = estados.filter((e) => e.portfolio_id === p.id);
      const pausadas = ests.filter((e) => e.pausada);
      const cfgList = cfgs[p.id] ?? [];
      const cfgBySym = new Map(cfgList.map((c) => [c.symbol, c]));
      const snapBySym = new Map(
        snaps.filter((s) => s.portfolio_id === p.id).map((s) => [s.symbol, s]),
      );

      // Posições abertas + mark-to-market
      const openLegs = ests.filter((e) => e.ciclo_ativo && e.preco_medio && e.qtd_total).map((e) => {
        const cfg = cfgBySym.get(e.symbol);
        const snap = snapBySym.get(e.symbol);
        const price = snap?.price != null ? Number(snap.price) : null;
        const avg = Number(e.preco_medio);
        const qty = Number(e.qtd_total);
        const alav = Number(cfg?.alavancagem ?? 1);
        const isShort = e.lado === "short";
        const pnl = price != null
          ? ((isShort ? (avg - price) : (price - avg)) / avg) * (avg * qty) * alav
          : 0;
        return { symbol: e.symbol, lado: e.lado, avg, qty, price, alav, pnl, so_usadas: e.so_usadas ?? 0 };
      });
      const unrealized = openLegs.reduce((a, l) => a + l.pnl, 0);
      const abertas = openLegs.length;

      const pior = piorCasoMargemPortfolio(p as any, cfgList as any, estrategias as any);
      const util = (pior / Math.max(1, Number(p.capital_usd))) * 100;
      const now = Date.now();
      const days = Math.max(1, (now - new Date(p.created_at).getTime()) / 86400000);
      const dailyAvg = Number(p.lucro_acumulado) / days;
      const roi = (Number(p.lucro_acumulado) / Math.max(1, Number(p.capital_usd))) * 100;
      const roiAnual = roi * (365 / days);
      const realizado = closed.reduce((a, o) => a + Number(o.pnl_usd), 0);
      const pnlTotal = realizado + unrealized;

      const recs: Rec[] = [];
      if (p.parado) recs.push({ level: "critico", texto: "Portfólio parado (guardas dispararam). Investigue no dashboard antes de reativar." });
      if (p.kill_switch) recs.push({ level: "critico", texto: "Kill switch ATIVO — nenhuma nova posição abre. Retomar manualmente após revisar." });
      if (unrealized < 0 && Math.abs(unrealized) > Math.max(0, realizado)) {
        recs.push({ level: "critico", texto: `ATENÇÃO: lucro no papel — ${abertas} posição(ões) aberta(s) somam ${formatUsd(unrealized)} não-realizado, maior (em módulo) que o realizado (${formatUsd(realizado)}). O resultado atual pode virar prejuízo se fechar agora.` });
      } else if (unrealized < 0 && abertas > 0) {
        recs.push({ level: "atencao", texto: `${abertas} posição(ões) aberta(s) no vermelho: ${formatUsd(unrealized)} não-realizado. Realizado ainda cobre (${formatUsd(realizado)}).` });
      }
      if (p.profit_guard_hit_at) {
        recs.push({ level: "ok", texto: `PROFIT GUARD atingido em ${new Date(p.profit_guard_hit_at).toLocaleDateString()}. Lucro protegido: ${formatUsd(Number(p.lucro_protegido_usd ?? 0))}. Considere sacar.` });
      }
      if (pausadas.length > 0) {
        const grupos = new Set(pausadas.map((x) => x.erro || "erro"));
        recs.push({ level: "atencao", texto: `${pausadas.length} moeda(s) pausada(s): ${[...grupos].join(", ")}. Auto-restart tenta a cada 10min.` });
      }
      if (util > 85) recs.push({ level: "atencao", texto: `Super-alocação: pior caso usa ${util.toFixed(0)}% do capital. Reduza max_so ou first_order.` });
      if (util < 30 && cfgList.length > 0) recs.push({ level: "otimizar", texto: `Sub-utilizado: pior caso usa só ${util.toFixed(0)}% do capital. Cabe mais moeda ou first_order maior.` });
      if (closed.length >= 5 && winRate < 55) recs.push({ level: "otimizar", texto: `Taxa de acerto baixa (${winRate.toFixed(0)}%). Considere TP mais próximo ou estratégia menos agressiva.` });
      if (closed.length >= 5 && pf < 1 && pf > 0) recs.push({ level: "critico", texto: `Profit factor < 1 (${pf.toFixed(2)}): perdas > ganhos. Revise estratégia.` });
      if (closed.length >= 10 && pf >= 2 && unrealized >= 0) recs.push({ level: "ok", texto: `Excelente: PF ${pf.toFixed(2)}, WR ${winRate.toFixed(0)}%. Considere aumentar capital.` });
      if (os.length === 0 && days > 1) recs.push({ level: "atencao", texto: "Nenhuma ordem em >24h. Filtro de tendência pode estar bloqueando ou config sem sinal." });
      if (p.filtro_tendencia_ativo === false && p.hedge_mode) recs.push({ level: "otimizar", texto: "Hedge (long+short) sem filtro de tendência: opera nos dois lados sempre. OK, mas dobra consumo de capital." });
      if (recs.length === 0) recs.push({ level: "ok", texto: "Configuração equilibrada. Sem alertas." });

      return {
        p, total: closed.length, wins: wins.length, losses: losses.length, winRate, pf,
        grossW, grossL, util, dailyAvg, roi, roiAnual, abertas, pausadas: pausadas.length,
        moedas: cfgList.length, recs, pior,
        ajustado: pior > 0 ? Number(p.lucro_acumulado) / (pior / Number(p.capital_usd)) : 0,
        realizado, unrealized, pnlTotal, openLegs,
        dias: days,
      };
    }).sort((a, b) => b.ajustado - a.ajustado);
  }, [portfoliosView, ordensView, estados, snaps, cfgs, estrategias]);

  const globalUnrealized = useMemo(() => perPortfolio.reduce((a, r) => a + r.unrealized, 0), [perPortfolio]);
  const globalRealized = useMemo(() => perPortfolio.reduce((a, r) => a + r.realizado, 0), [perPortfolio]);


  const statsPorEstrategia = useMemo(() => {
    const map: Record<string, any> = {};
    for (const p of perPortfolio) {
      const pCfgs = cfgs[p.p.id] ?? [];
      for (const c of pCfgs) {
        const estKey = c.estrategia;
        const est = estrategias[estKey];
        if (!est) continue;
        const s = (map[estKey] ||= { 
          key: estKey, label: est.label || estKey, pnl: 0, ciclos: 0, wins: 0, losses: 0, riskSum: 0, portCount: 0 
        });
        
        // Ordens desta moeda neste portfolio
        const os = ordensView.filter(o => o.portfolio_id === p.p.id && o.symbol === c.symbol);
        const closed = os.filter(o => o.pnl_usd != null && (o.tipo === "tp" || o.tipo === "stop" || o.tipo === "flatten_manual" || o.tipo === "flatten_feed_morto"));
        
        s.pnl += closed.reduce((a, o) => a + Number(o.pnl_usd), 0);
        s.ciclos += closed.length;
        s.wins += closed.filter(o => Number(o.pnl_usd) > 0).length;
        s.losses += closed.filter(o => Number(o.pnl_usd) < 0).length;
        
        // Passa portfolio inteiro (via wrapper de 1 moeda) pra respeitar hedge_mode / one-way.
        const piorMoeda = piorCasoMargemPortfolio(p.p as any, [c] as any, estrategias as any);
        s.riskSum += (piorMoeda / Math.max(1, Number(p.p.capital_usd))) * 100;
        s.portCount++;
      }
    }
    return Object.values(map).map(s => {
      const wr = s.ciclos ? (s.wins / s.ciclos) * 100 : 0;
      const avgWin = s.wins ? (s.pnl / s.wins) : 0; // Simplificado
      return {
        ...s,
        winRate: wr,
        avgRisk: s.portCount ? s.riskSum / s.portCount : 0,
        expectancy: s.ciclos ? s.pnl / s.ciclos : 0
      };
    }).sort((a, b) => b.pnl - a.pnl);
  }, [perPortfolio, cfgs, estrategias, ordensView]);

  if (loading) return <div className="py-20 text-center text-sm text-[color:var(--fg-muted)]">Carregando relatórios…</div>;

  const handleExportPdf = () => {
    gerarPdfRelatorio({
      global: globalStats,
      perPortfolio,
      statsPorEstrategia,
      ordens,
      estados,
      cfgs,
    });
  };

  return (
    <div className="space-y-5 pb-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[26px] font-medium">Relatórios</h1>
          <p className="mt-1 text-xs text-[color:var(--fg-muted)]">Análise detalhada, projeções e recomendações automáticas por portfólio.</p>
        </div>
        <button
          onClick={handleExportPdf}
          className="flex items-center gap-1.5 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-2 text-[11px] font-medium hover:bg-[color:var(--surface-muted)]"
        >
          <Download size={13} /> Salvar em PDF
        </button>
      </header>

      {/* Escopo: real (mainnet) × fake (dry_run + testnet) × tudo. Não misturar taxas. */}
      <div className="flex items-center gap-2 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] p-1 w-fit">
        {([
          { k: "real", label: "Real (mainnet)", count: portfolios.filter(p => isReal(p.execucao_modo)).length },
          { k: "fake", label: "Fake (dry-run + testnet)", count: portfolios.filter(p => !isReal(p.execucao_modo)).length },
          { k: "tudo", label: "Tudo", count: portfolios.length },
        ] as const).map((opt) => (
          <button
            key={opt.k}
            onClick={() => setScope(opt.k)}
            className={`px-3 py-1.5 rounded-[8px] text-[11px] font-medium transition-colors ${
              scope === opt.k
                ? "bg-[color:var(--surface-muted)] text-[color:var(--foreground)]"
                : "text-[color:var(--fg-muted)] hover:text-[color:var(--foreground)]"
            }`}
          >
            {opt.label} <span className="opacity-60">· {opt.count}</span>
          </button>
        ))}
      </div>
      {scope === "real" && portfoliosView.length === 0 && (
        <div className="rounded-[10px] border border-dashed border-[color:var(--border)] p-4 text-center text-[11px] text-[color:var(--fg-muted)]">
          Nenhum portfólio em mainnet ainda. Os dados abaixo aparecem quando você anexar credencial e promover algum portfólio pra real.
        </div>
      )}


      {/* Rankings customizados */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Ranking por Estratégia */}
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
          <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center justify-between">
            <div className="flex items-center gap-1.5"><Activity size={12} /> ranking por estratégia</div>
            <InfoTip text="Performance agregada de cada estratégia considerando todos os portfólios que a utilizam." />
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-[color:var(--hairline)] text-[9px] caps text-[color:var(--fg-muted)]">
                  <th className="py-2 text-left">estratégia</th>
                  <th className="py-2 text-right">pnl total</th>
                  <th className="py-2 text-right">wr</th>
                  <th className="py-2 text-right">expectativa</th>
                  <th className="py-2 text-right">risco médio</th>
                </tr>
              </thead>
              <tbody>
                {statsPorEstrategia.map(s => (
                  <tr key={s.key} className="border-b border-[color:var(--hairline)] last:border-0">
                    <td className="py-2 font-medium">{s.label}</td>
                    <td className={`py-2 text-right mono ${pnlColor(s.pnl)}`}>{formatUsd(s.pnl)}</td>
                    <td className="py-2 text-right mono">{s.winRate.toFixed(0)}%</td>
                    <td className={`py-2 text-right mono ${pnlColor(s.expectancy)}`}>{formatUsd(s.expectancy)}</td>
                    <td className="py-2 text-right mono text-[color:var(--loss)]">{s.avgRisk.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Ranking por Portfólio (Ajustado) */}
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
          <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center justify-between">
            <div className="flex items-center gap-1.5"><Trophy size={12} /> retorno ajustado ao risco</div>
            <InfoTip text="Ordenado por PnL ÷ % de risco (Pior Caso). Mostra quem lucra mais por unidade de risco assumida." />
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-[color:var(--hairline)] text-[9px] caps text-[color:var(--fg-muted)]">
                  <th className="py-2 text-left">portfólio</th>
                  <th className="py-2 text-right">ajustado</th>
                  <th className="py-2 text-right">realizado</th>
                  <th className="py-2 text-right">risco</th>
                </tr>
              </thead>
              <tbody>
                {perPortfolio.slice(0, 5).map(r => (
                  <tr key={r.p.id} className="border-b border-[color:var(--hairline)] last:border-0">
                    <td className="py-2 font-medium truncate max-w-[80px]">{r.p.nome}</td>
                    <td className="py-2 text-right mono font-bold text-[color:var(--accent-gold)]">{r.ajustado.toFixed(2)}</td>
                    <td className={`py-2 text-right mono ${pnlColor(r.realizado)}`}>{formatUsd(r.realizado)}</td>
                    <td className="py-2 text-right mono">{r.util.toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Realizado × Não-realizado — Global */}
      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center gap-1.5">
          <Wallet size={12} /> realizado × não-realizado (global)
          <InfoTip text="Realizado = posições fechadas (dinheiro no bolso). Não-realizado = mark-to-market das posições AINDA ABERTAS ao preço atual. Pode ser negativo." />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <div>
            <div className="caps text-[9px] text-[color:var(--fg-muted)]">realizado</div>
            <div className={`mono mt-0.5 text-[18px] font-medium ${pnlColor(globalRealized)}`}>{globalRealized >= 0 ? "+" : ""}{formatUsd(globalRealized)}</div>
            <div className="text-[9px] text-[color:var(--fg-muted)] mt-0.5">no bolso</div>
          </div>
          <div>
            <div className="caps text-[9px] text-[color:var(--fg-muted)]">não-realizado</div>
            <div className={`mono mt-0.5 text-[18px] font-medium ${pnlColor(globalUnrealized)}`}>{globalUnrealized >= 0 ? "+" : ""}{formatUsd(globalUnrealized)}</div>
            <div className="text-[9px] text-[color:var(--fg-muted)] mt-0.5">no papel · posições abertas</div>
          </div>
          <div>
            <div className="caps text-[9px] text-[color:var(--fg-muted)]">total (mtm)</div>
            <div className={`mono mt-0.5 text-[18px] font-medium ${pnlColor(globalRealized + globalUnrealized)}`}>{(globalRealized + globalUnrealized) >= 0 ? "+" : ""}{formatUsd(globalRealized + globalUnrealized)}</div>
            <div className="text-[9px] text-[color:var(--fg-muted)] mt-0.5">se fechasse tudo agora</div>
          </div>
        </div>
      </section>

      {/* Meta info e status de dados */}
      <section className="rounded-[14px] border border-dashed border-[color:var(--border)] p-3 flex flex-wrap gap-4 items-center justify-between">
        <div className="text-[10px] text-[color:var(--fg-muted)] flex items-center gap-2">
          <Activity size={12} /> 
          <span>Status dos Dados: <b>{closedOrdersCount}</b> operações fechadas (realizadas) · <b>{perPortfolio.reduce((a,r)=>a+r.abertas,0)}</b> posições abertas · média <b>{perPortfolio[0]?.dias.toFixed(0) || 0}</b> dias.</span>
        </div>
      </section>


      {/* Panorama global */}
      <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center gap-1.5">
          <Activity size={12} /> panorama geral
          <InfoTip text="Todas as operações fechadas somadas (real + testnet + simulação). Projeções baseadas no ritmo dos últimos 7 dias." />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="operações" value={globalStats.total} />
          <Stat label="taxa de acerto" value={`${globalStats.winRate.toFixed(0)}%`} />
          <Stat label="profit factor" value={globalStats.profitFactor === Infinity ? "∞" : globalStats.profitFactor.toFixed(2)}
            hint="Ganhos ÷ perdas. >1.5 é bom, >2 é excelente." />
          <Stat label="média diária (7d)" value={`${globalStats.dailyAvg >= 0 ? "+" : ""}${formatUsd(globalStats.dailyAvg)}`}
            color={pnlColor(globalStats.dailyAvg)} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40 p-3 sm:grid-cols-2">
          <div>
            <div className="caps text-[9px] text-[color:var(--fg-muted)] flex items-center gap-1">
              <Target size={11} /> projeção 30 dias
            </div>
            <div className={`mono mt-0.5 text-[18px] font-medium ${pnlColor(globalStats.proj30)}`}>
              {globalStats.proj30 >= 0 ? "+" : ""}{formatUsd(globalStats.proj30)}
            </div>
          </div>
          <div>
            <div className="caps text-[9px] text-[color:var(--fg-muted)] flex items-center gap-1">
              <TrendingUp size={11} /> projeção 12 meses
            </div>
            <div className={`mono mt-0.5 text-[18px] font-medium ${pnlColor(globalStats.proj365)}`}>
              {globalStats.proj365 >= 0 ? "+" : ""}{formatUsd(globalStats.proj365)}
            </div>
          </div>
        </div>
        <p className="mt-2 text-[10px] text-[color:var(--fg-muted)]">
          Projeção linear pelo ritmo de 7d. Não é garantia — mercado é volátil e o ritmo real pode variar bastante.
        </p>
      </section>

      {/* Por portfólio */}
      <section className="space-y-3">
        <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center gap-1.5">
          <Sparkles size={12} /> análise por portfólio
        </div>
        {perPortfolio.map((r) => (
          <PortfolioReport key={r.p.id} r={r} />
        ))}
      </section>
    </div>
  );
}

function Stat({ label, value, hint, color }: { label: string; value: string | number; hint?: string; color?: string }) {
  return (
    <div>
      <div className="caps text-[9px] text-[color:var(--fg-muted)] flex items-center gap-1">
        {label}
        {hint && <InfoTip text={hint} />}
      </div>
      <div className={`mono mt-0.5 text-[17px] font-medium ${color ?? ""}`}>{value}</div>
    </div>
  );
}

function PortfolioReport({ r }: { r: any }) {
  const p = r.p;
  const alertaPapel = r.unrealized < 0 && Math.abs(r.unrealized) > Math.max(0, r.realizado);
  return (
    <div className={`rounded-[14px] border p-4 ${alertaPapel ? "border-[color:var(--loss)]/50 bg-[color:var(--loss)]/5" : "border-[color:var(--border)] bg-[color:var(--card)]"}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Link to="/portfolio/$id" params={{ id: p.id }} className="text-[15px] font-medium hover:underline">
              {p.nome}
            </Link>
            <ExecBadge modo={p.execucao_modo ?? "dry_run"} />
            {p.kill_switch && <span className="text-[9px] px-1.5 py-0.5 rounded border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/10 text-[color:var(--loss)]">KILL SWITCH{p.kill_switch_motivo ? ` · ${p.kill_switch_motivo}` : ""}</span>}
          </div>
          <div className="mt-1 text-[10px] text-[color:var(--fg-muted)]">
            {r.moedas} moeda(s) · <b>{r.abertas}</b> aberta(s) · {p.hedge_mode ? "long+short" : "long"} · {p.modo} · {r.dias.toFixed(0)} dias
          </div>
        </div>
        <Link to="/portfolio/$id" params={{ id: p.id }} className="text-[color:var(--fg-muted)] hover:text-[color:var(--foreground)]">
          <ChevronRight size={18} />
        </Link>
      </div>

      {/* PnL breakdown: realizado / não-realizado / total */}
      <div className="mt-3 grid grid-cols-3 gap-2 rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40 p-3">
        <div>
          <div className="caps text-[9px] text-[color:var(--fg-muted)]">realizado</div>
          <div className={`mono mt-0.5 text-[15px] font-medium ${pnlColor(r.realizado)}`}>{r.realizado >= 0 ? "+" : ""}{formatUsd(r.realizado)}</div>
          <div className="text-[9px] text-[color:var(--fg-muted)]">{r.wins}W / {r.losses}L fechadas</div>
        </div>
        <div>
          <div className="caps text-[9px] text-[color:var(--fg-muted)]">não-realizado</div>
          <div className={`mono mt-0.5 text-[15px] font-medium ${pnlColor(r.unrealized)}`}>{r.unrealized >= 0 ? "+" : ""}{formatUsd(r.unrealized)}</div>
          <div className="text-[9px] text-[color:var(--fg-muted)]">{r.abertas} aberta(s) · a mercado</div>
        </div>
        <div>
          <div className="caps text-[9px] text-[color:var(--fg-muted)]">total (mtm)</div>
          <div className={`mono mt-0.5 text-[15px] font-medium ${pnlColor(r.pnlTotal)}`}>{r.pnlTotal >= 0 ? "+" : ""}{formatUsd(r.pnlTotal)}</div>
          <div className="text-[9px] text-[color:var(--fg-muted)]">se fechasse agora</div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
        <Stat label="ajustado" value={r.ajustado.toFixed(2)} hint="PnL ÷ % de risco. Eficiência por unidade de risco." color="text-[color:var(--accent-gold)]" />
        <Stat label="roi anual" value={`${r.roiAnual >= 0 ? "+" : ""}${r.roiAnual.toFixed(1)}%`} color={pnlColor(r.roiAnual)} />
        <Stat label="wr" value={`${r.winRate.toFixed(0)}%`} />
        <Stat label="pf" value={r.pf === Infinity ? "∞" : r.pf.toFixed(2)} />
        <Stat label="w/l" value={`${r.wins}/${r.losses}`} />
        <Stat label="risco" value={`${r.util.toFixed(0)}%`} color={r.util > 85 ? "text-[color:var(--loss)]" : r.util < 30 ? "text-[color:var(--fg-muted)]" : ""} />
      </div>

      {/* Posições abertas — raio-X */}
      {r.openLegs.length > 0 && (
        <div className="mt-3 rounded-[10px] border border-[color:var(--hairline)] p-2">
          <div className="caps text-[9px] text-[color:var(--fg-muted)] mb-1.5">posições abertas · mark-to-market</div>
          <div className="overflow-x-auto">
            <table className="w-full text-[10.5px]">
              <thead>
                <tr className="text-[9px] caps text-[color:var(--fg-muted)] border-b border-[color:var(--hairline)]">
                  <th className="py-1 text-left">moeda</th>
                  <th className="py-1 text-left">lado</th>
                  <th className="py-1 text-right">avg</th>
                  <th className="py-1 text-right">preço</th>
                  <th className="py-1 text-right">SO</th>
                  <th className="py-1 text-right">pnl não-realizado</th>
                </tr>
              </thead>
              <tbody>
                {r.openLegs.map((l: any) => (
                  <tr key={`${l.symbol}-${l.lado}`} className="border-b border-[color:var(--hairline)] last:border-0">
                    <td className="py-1 mono">{l.symbol.replace(/USDT$/, "")}</td>
                    <td className="py-1 mono">{l.lado ?? "—"}</td>
                    <td className="py-1 text-right mono">{l.avg.toFixed(6)}</td>
                    <td className="py-1 text-right mono">{l.price != null ? l.price.toFixed(6) : "—"}</td>
                    <td className="py-1 text-right mono">{l.so_usadas}</td>
                    <td className={`py-1 text-right mono ${pnlColor(l.pnl)}`}>{l.pnl >= 0 ? "+" : ""}{formatUsd(l.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-3 space-y-1.5">
        {r.recs.map((rec: Rec, i: number) => (
          <RecItem key={i} rec={rec} />
        ))}
      </div>
    </div>
  );
}


function RecItem({ rec }: { rec: Rec }) {
  const meta = {
    critico: { icon: AlertTriangle, cls: "border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 text-[color:var(--loss)]" },
    atencao: { icon: AlertTriangle, cls: "border-amber-500/40 bg-amber-500/5 text-amber-500" },
    otimizar: { icon: TrendingUp, cls: "border-[color:var(--accent-gold)]/30 bg-[color:var(--accent-gold)]/5 text-[color:var(--accent-gold)]" },
    ok: { icon: TrendingUp, cls: "border-[color:var(--profit)]/30 bg-[color:var(--profit)]/5 text-[color:var(--profit)]" },
  }[rec.level];
  const Icon = meta.icon;
  return (
    <div className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-[11px] ${meta.cls}`}>
      <Icon size={12} className="mt-0.5 shrink-0" />
      <span className="text-[color:var(--foreground)]">{rec.texto}</span>
    </div>
  );
}
