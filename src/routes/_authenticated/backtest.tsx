import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatUsd, pnlColor } from "@/lib/modos";
import { SCENARIOS, type Scenario } from "@/lib/backtest-scenarios";
import { simular, type BacktestResult, type PortfolioSimConfig } from "@/lib/backtest-engine";
import { TrendingDown, TrendingUp, Zap, Play, Skull, Shield, AlertTriangle, Grid3x3 } from "lucide-react";

export const Route = createFileRoute("/_authenticated/backtest")({
  ssr: false,
  component: BacktestPage,
});

type PortfolioRow = {
  id: string;
  nome: string;
  capital_usd: number;
  modo: string;
  hedge_mode: boolean;
  stop_loss_pct: number;
  execucao_modo: string | null;
  lucro_acumulado: number;
  ativo: boolean;
  equity_guard_cut_loss_usd: number | null;
  trailing_dd_pct: number | null;
  perda_maxima_dia_usd: number | null;
};


type ModoRow = { modo: string; max_so: number; base_pct: number; desvio_pct: number; mult_desvio: number; mult_volume: number; tp_pct: number };
type MoedaCfg = { symbol: string; first_order_long_usd: number; first_order_short_usd: number; alavancagem: number; posicao: "long" | "short" | "long+short"; dobrar_long: boolean; dobrar_short: boolean };

function BacktestPage() {
  const [portfolios, setPortfolios] = useState<PortfolioRow[]>([]);
  const [modos, setModos] = useState<Record<string, ModoRow>>({});
  const [selectedPortfolioId, setSelectedPortfolioId] = useState<string | null>(null);
  const [selectedScenarioKey, setSelectedScenarioKey] = useState<string>(SCENARIOS[0].key);
  const [moedasCfg, setMoedasCfg] = useState<MoedaCfg[]>([]);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [batch, setBatch] = useState<null | { rows: Array<{ portfolio: PortfolioRow; results: Array<{ scenario: Scenario; result: BacktestResult }> }> }>(null);
  const [batchRunning, setBatchRunning] = useState(false);

  useEffect(() => {
    (async () => {
      const [{ data: ps }, { data: ms }] = await Promise.all([
        supabase.from("portfolios").select("id, nome, capital_usd, modo, hedge_mode, stop_loss_pct, execucao_modo, lucro_acumulado, ativo, equity_guard_cut_loss_usd, trailing_dd_pct, perda_maxima_dia_usd").eq("is_lab", false).order("lucro_acumulado", { ascending: false }),
        supabase.from("config_modos").select("*"),
      ]);
      const ports = (ps ?? []) as PortfolioRow[];
      setPortfolios(ports);
      const modosMap: Record<string, ModoRow> = {};
      for (const m of (ms ?? []) as ModoRow[]) modosMap[m.modo] = m;
      setModos(modosMap);
      // Sugerir a persona campeã (maior lucro_acumulado)
      if (ports.length > 0) setSelectedPortfolioId(ports[0].id);
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    if (!selectedPortfolioId) { setMoedasCfg([]); return; }
    (async () => {
      const { data } = await supabase
        .from("moedas_config")
        .select("symbol, first_order_long_usd, first_order_short_usd, alavancagem, posicao, dobrar_long, dobrar_short")
        .eq("portfolio_id", selectedPortfolioId);
      setMoedasCfg((data ?? []) as MoedaCfg[]);
    })();
    setResult(null); // limpa resultado ao trocar portfólio
  }, [selectedPortfolioId]);

  const portfolio = useMemo(() => portfolios.find((p) => p.id === selectedPortfolioId) ?? null, [portfolios, selectedPortfolioId]);
  const scenario = useMemo(() => SCENARIOS.find((s) => s.key === selectedScenarioKey) ?? SCENARIOS[0], [selectedScenarioKey]);
  const modo = portfolio ? modos[portfolio.modo] : null;

  const pronto = !!(portfolio && modo && moedasCfg.length > 0);

  function rodar() {
    if (!pronto || !portfolio || !modo) return;
    setRunning(true);
    // Trava a UI só um tick pra mostrar o "rodando"; o backtest é síncrono e rápido.
    setTimeout(() => {
      const cfg: PortfolioSimConfig = {
        capital_usd: Number(portfolio.capital_usd),
        hedge_mode: portfolio.hedge_mode,
        stop_loss_pct: Number(portfolio.stop_loss_pct) || 7,
        modo: {
          max_so: modo.max_so,
          base_pct: modo.base_pct,
          desvio_pct: modo.desvio_pct,
          mult_desvio: modo.mult_desvio,
          mult_volume: modo.mult_volume,
          tp_pct: modo.tp_pct,
        },
        moedas: moedasCfg.map((m) => ({
          symbol: m.symbol,
          first_order_long_usd: Number(m.first_order_long_usd) || 0,
          first_order_short_usd: Number(m.first_order_short_usd) || 0,
          alavancagem: Number(m.alavancagem) || 1,
          posicao: (m.posicao as any) || "long",
          dobrar_long: !!m.dobrar_long,
          dobrar_short: !!m.dobrar_short,
        })),
        guards: {
          equity_guard_cut_loss_usd: portfolio.equity_guard_cut_loss_usd ?? undefined,
          trailing_dd_pct: portfolio.trailing_dd_pct ?? undefined,
          perda_maxima_dia_usd: portfolio.perda_maxima_dia_usd ?? undefined,
          candlesPerDay: scenario.candlesPerDay,
        },
      };
      const r = simular(cfg, scenario.precos, scenario.altBeta);
      setResult(r);
      setRunning(false);
    }, 50);
  }

  // Modo batch: roda TODAS as personas contra TODOS os cenários.
  // Busca moedas_config em lote uma vez pra não explodir requests.
  async function rodarTudo() {
    if (portfolios.length === 0) return;
    setBatchRunning(true);
    setBatch(null);
    const ativos = portfolios.filter((p) => p.ativo);
    const { data: cfgAll } = await supabase
      .from("moedas_config")
      .select("portfolio_id, symbol, first_order_long_usd, first_order_short_usd, alavancagem, posicao, dobrar_long, dobrar_short")
      .in("portfolio_id", ativos.map((p) => p.id));
    const cfgByPort = new Map<string, MoedaCfg[]>();
    for (const c of (cfgAll ?? []) as any[]) {
      const arr = cfgByPort.get(c.portfolio_id) ?? [];
      arr.push(c);
      cfgByPort.set(c.portfolio_id, arr);
    }

    const rows: Array<{ portfolio: PortfolioRow; results: Array<{ scenario: Scenario; result: BacktestResult }> }> = [];
    for (const p of ativos) {
      const m = modos[p.modo];
      const cfgs = cfgByPort.get(p.id) ?? [];
      if (!m || cfgs.length === 0) continue;
      const buildCfg = (sc: Scenario): PortfolioSimConfig => ({
        capital_usd: Number(p.capital_usd),
        hedge_mode: p.hedge_mode,
        stop_loss_pct: Number(p.stop_loss_pct) || 7,
        modo: { max_so: m.max_so, base_pct: m.base_pct, desvio_pct: m.desvio_pct, mult_desvio: m.mult_desvio, mult_volume: m.mult_volume, tp_pct: m.tp_pct },
        moedas: cfgs.map((c) => ({
          symbol: c.symbol,
          first_order_long_usd: Number(c.first_order_long_usd) || 0,
          first_order_short_usd: Number(c.first_order_short_usd) || 0,
          alavancagem: Number(c.alavancagem) || 1,
          posicao: (c.posicao as any) || "long",
          dobrar_long: !!c.dobrar_long,
          dobrar_short: !!c.dobrar_short,
        })),
        guards: {
          equity_guard_cut_loss_usd: p.equity_guard_cut_loss_usd ?? undefined,
          trailing_dd_pct: p.trailing_dd_pct ?? undefined,
          perda_maxima_dia_usd: p.perda_maxima_dia_usd ?? undefined,
          candlesPerDay: sc.candlesPerDay,
        },
      });
      const results = SCENARIOS.map((sc) => ({ scenario: sc, result: simular(buildCfg(sc), sc.precos, sc.altBeta) }));
      rows.push({ portfolio: p, results });
    }
    setBatch({ rows });
    setBatchRunning(false);
  }

  return (
    <div className="pb-6">
      <div className="mb-5">
        <h1 className="flex items-center gap-2 font-display text-2xl text-[color:var(--foreground)]">
          <Skull size={22} className="text-[color:var(--loss)]" /> Backtest — Sala de Tortura
        </h1>
        <p className="mt-1 text-xs text-[color:var(--fg-secondary)]">
          Pega a persona escolhida e joga ela nas piores catástrofes do mercado cripto. Se sobreviver aqui, aguenta o rojão real. Tudo fake — nenhuma ordem sai daqui.
        </p>
      </div>

      {loading && (
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-6 text-center text-xs text-[color:var(--fg-secondary)]">
          carregando…
        </div>
      )}

      {!loading && (
        <>
          {/* MATRIZ: rodar TODAS as personas contra TODOS os cenários */}
          <section className="mb-4 rounded-2xl border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold)]/5 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[color:var(--accent-gold)]">
                  <Grid3x3 size={14} />
                  <span className="caps text-[10px]">matriz completa</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--fg-secondary)]">
                  Roda TODAS as personas ativas contra TODOS os {SCENARIOS.length} cenários de catástrofe. Ranking honesto de quem sobrevive antes de anexar credencial.
                </p>
              </div>
              <button
                onClick={rodarTudo}
                disabled={batchRunning || portfolios.length === 0}
                className={`shrink-0 rounded-xl border px-3 py-2 text-[12px] font-medium transition ${
                  batchRunning || portfolios.length === 0
                    ? "cursor-not-allowed border-[color:var(--border)] bg-[color:var(--card)] text-[color:var(--fg-muted)]"
                    : "border-[color:var(--accent-gold)]/60 bg-[color:var(--accent-gold)]/10 text-[color:var(--accent-gold)] hover:bg-[color:var(--accent-gold)]/20"
                }`}
              >
                {batchRunning ? "rodando…" : "Rodar tudo × tudo"}
              </button>
            </div>
            {batch && <MatrixResultado batch={batch} />}
          </section>

          {/* 1) Persona */}
          <section className="mb-4 rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <div className="caps mb-2 text-[10px] text-[color:var(--fg-secondary)]">1 · persona pra torturar</div>
            {portfolios.length === 0 && <div className="text-xs text-[color:var(--fg-secondary)]">Nenhum portfólio criado ainda.</div>}
            <div className="grid gap-2">
              {portfolios.map((p) => {
                const selected = p.id === selectedPortfolioId;
                const lucroTag = Number(p.lucro_acumulado) > 0 ? "campeã" : Number(p.lucro_acumulado) < 0 ? "no vermelho" : "neutra";
                return (
                  <button
                    key={p.id}
                    onClick={() => setSelectedPortfolioId(p.id)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                      selected
                        ? "border-[color:var(--accent-gold)] bg-[color:var(--accent-gold)]/5"
                        : "border-[color:var(--border)] hover:border-[color:var(--fg-muted)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-[color:var(--foreground)]">{p.nome}</div>
                      <div className="mt-0.5 text-[10px] text-[color:var(--fg-secondary)]">
                        {p.modo} · {p.hedge_mode ? "hedge" : "só long"} · capital {formatUsd(p.capital_usd)} · stop {Number(p.stop_loss_pct).toFixed(1)}%
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`text-sm ${pnlColor(p.lucro_acumulado)}`}>{formatUsd(p.lucro_acumulado)}</div>
                      <div className="mt-0.5 text-[9px] uppercase tracking-wider text-[color:var(--fg-muted)]">{lucroTag}</div>
                    </div>
                  </button>
                );
              })}
            </div>
            {portfolio && moedasCfg.length === 0 && (
              <div className="mt-2 text-[11px] text-[color:var(--loss)]">Esta persona não tem moedas configuradas — não dá pra simular.</div>
            )}
          </section>

          {/* 2) Cenário */}
          <section className="mb-4 rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <div className="caps mb-2 text-[10px] text-[color:var(--fg-secondary)]">2 · cenário de catástrofe</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {SCENARIOS.map((s) => (
                <ScenarioCard key={s.key} scenario={s} selected={selectedScenarioKey === s.key} onSelect={() => setSelectedScenarioKey(s.key)} />
              ))}
            </div>
          </section>

          {/* 3) Rodar */}
          <section className="mb-4">
            <button
              disabled={!pronto || running}
              onClick={rodar}
              className={`flex w-full items-center justify-center gap-2 rounded-xl border py-3 text-sm font-medium transition ${
                !pronto || running
                  ? "cursor-not-allowed border-[color:var(--border)] bg-[color:var(--card)] text-[color:var(--fg-muted)]"
                  : "border-[color:var(--accent-gold)]/60 bg-[color:var(--accent-gold)]/10 text-[color:var(--accent-gold)] hover:bg-[color:var(--accent-gold)]/20"
              }`}
            >
              <Play size={16} /> {running ? "simulando…" : "Rodar backtest"}
            </button>
            <p className="mt-2 text-center text-[10px] text-[color:var(--fg-muted)]">
              Aproximação — o engine real tem detalhes extras (funding, taxas exatas, filtro de tendência). Aqui é pra ter uma noção honesta.
            </p>
          </section>

          {/* 4) Resultado */}
          {result && portfolio && <ResultadoBloco result={result} portfolio={portfolio} scenario={scenario} moedas={moedasCfg} />}
        </>
      )}
    </div>
  );
}

function ScenarioCard({ scenario, selected, onSelect }: { scenario: Scenario; selected: boolean; onSelect: () => void }) {
  const Icon = scenario.direcao === "queda" ? TrendingDown : scenario.direcao === "alta" ? TrendingUp : Zap;
  const iconColor =
    scenario.direcao === "queda" ? "text-[color:var(--loss)]" : scenario.direcao === "alta" ? "text-[color:var(--profit)]" : "text-[color:var(--accent-gold)]";
  // menor/maior valor da série pra mostrar magnitude
  const min = Math.min(...scenario.precos);
  const max = Math.max(...scenario.precos);
  const varMax = ((min - 1) * 100).toFixed(0);
  const varMaxUp = ((max - 1) * 100).toFixed(0);
  return (
    <button
      onClick={onSelect}
      className={`rounded-xl border p-3 text-left transition ${
        selected
          ? "border-[color:var(--accent-gold)] bg-[color:var(--accent-gold)]/5"
          : "border-[color:var(--border)] hover:border-[color:var(--fg-muted)]"
      }`}
    >
      <div className="flex items-center gap-2">
        <Icon size={16} className={iconColor} />
        <div className="text-sm text-[color:var(--foreground)]">{scenario.nome}</div>
      </div>
      <div className="mt-1 text-[10px] text-[color:var(--fg-muted)]">{scenario.data}</div>
      <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--fg-secondary)]">{scenario.descricao}</p>
      <div className="mt-2 flex gap-3 text-[10px]">
        <span className="text-[color:var(--loss)]">min {varMax}%</span>
        <span className="text-[color:var(--profit)]">max +{varMaxUp}%</span>
        <span className="text-[color:var(--fg-muted)]">altβ {scenario.altBeta.toFixed(1)}</span>
      </div>
    </button>
  );
}

function ResultadoBloco({ result, portfolio, scenario, moedas }: { result: BacktestResult; portfolio: PortfolioRow; scenario: Scenario; moedas: MoedaCfg[] }) {
  const { totais } = result;
  const capital = Number(portfolio.capital_usd);
  const equityFinal = capital + totais.pnl_total;
  const roi = capital > 0 ? (totais.pnl_total / capital) * 100 : 0;

  const veredictoCor = totais.sobreviveu
    ? totais.pnl_total >= 0
      ? "bg-[color:var(--profit)]/10 text-[color:var(--profit)] border-[color:var(--profit)]/40"
      : "bg-[color:var(--accent-gold)]/10 text-[color:var(--accent-gold)] border-[color:var(--accent-gold)]/40"
    : "bg-[color:var(--loss)]/10 text-[color:var(--loss)] border-[color:var(--loss)]/40";
  const veredictoTexto = totais.killSwitchTripped
    ? totais.guardHit === "equity_guard"
      ? "EQUITY GUARD disparou — fechou tudo e travou kill_switch"
      : "TRAILING DD disparou — fechou tudo e travou kill_switch"
    : !totais.sobreviveu
      ? "MORREU — equity caiu abaixo de 30% do capital"
      : totais.pnl_total >= 0
        ? "SOBREVIVEU com lucro"
        : "sobreviveu, mas sangrou";

  return (
    <section className="mb-4 space-y-3">
      <div className={`rounded-2xl border p-4 ${veredictoCor}`}>
        <div className="flex items-center gap-2">
          {totais.sobreviveu ? <Shield size={18} /> : <Skull size={18} />}
          <div className="text-sm font-medium">{veredictoTexto}</div>
        </div>
        <p className="mt-2 text-[11px] opacity-90">
          {scenario.nome} · persona <b>{portfolio.nome}</b> ({portfolio.modo}{portfolio.hedge_mode ? " · hedge" : ""})
        </p>
        {totais.diasPausados > 0 && (
          <p className="mt-1 text-[11px] opacity-90">
            <AlertTriangle size={12} className="inline" /> pausa por perda diária ativada {totais.diasPausados}× (bloqueou aberturas por 24h)
          </p>
        )}
      </div>


      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="pnl total" value={formatUsd(totais.pnl_total)} sub={`${roi >= 0 ? "+" : ""}${roi.toFixed(2)}%`} cor={pnlColor(totais.pnl_total)} />
        <Stat label="equity mín." value={`${totais.equityMinPct.toFixed(1)}%`} sub={`pior momento`} cor={totais.equityMinPct < 70 ? "text-[color:var(--loss)]" : "text-[color:var(--foreground)]"} />
        <Stat label="stops" value={String(totais.stops)} sub="ciclos estopados" cor={totais.stops > 5 ? "text-[color:var(--loss)]" : "text-[color:var(--foreground)]"} />
        <Stat label="tps" value={String(totais.tps)} sub="lucros fechados" cor={totais.tps > totais.stops ? "text-[color:var(--profit)]" : "text-[color:var(--foreground)]"} />
      </div>

      <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="caps mb-2 text-[10px] text-[color:var(--fg-secondary)]">quebra long × short</div>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-[color:var(--background)] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[color:var(--info)]">long</div>
            <div className={`mt-0.5 font-display text-lg ${pnlColor(totais.pnl_long)}`}>{formatUsd(totais.pnl_long)}</div>
          </div>
          <div className="rounded-lg bg-[color:var(--background)] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[color:var(--accent-gold)]">short</div>
            <div className={`mt-0.5 font-display text-lg ${pnlColor(totais.pnl_short)}`}>{formatUsd(totais.pnl_short)}</div>
          </div>
        </div>
      </div>

      {/* Curva de equity ASCII-ish (SVG simples) */}
      <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="caps mb-2 text-[10px] text-[color:var(--fg-secondary)]">curva de equity ao longo do cenário</div>
        <EquityChart curve={result.equityCurve} baseCapital={capital} />
        <div className="mt-2 flex justify-between text-[10px] text-[color:var(--fg-muted)]">
          <span>início: {formatUsd(capital)}</span>
          <span>mínimo: {formatUsd(Math.min(...result.equityCurve))}</span>
          <span>fim: {formatUsd(equityFinal)}</span>
        </div>
      </div>

      <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="caps mb-2 text-[10px] text-[color:var(--fg-secondary)]">por moeda</div>
        <div className="space-y-2">
          {result.simbolos.map((s) => {
            const cfg = moedas.find((m) => m.symbol === s.symbol);
            const pnl = s.pnl_long + s.pnl_short;
            const stops = s.stops_long + s.stops_short;
            const tps = s.tps_long + s.tps_short;
            return (
              <div key={s.symbol} className="rounded-lg bg-[color:var(--background)] p-3">
                <div className="flex items-center justify-between">
                  <div className="font-medium text-[color:var(--foreground)]">{s.symbol.replace("USDT", "")}</div>
                  <div className={`font-mono ${pnlColor(pnl)}`}>{formatUsd(pnl)}</div>
                </div>
                <div className="mt-1 grid grid-cols-4 gap-2 text-[10px] text-[color:var(--fg-secondary)]">
                  <span>long <span className={pnlColor(s.pnl_long)}>{formatUsd(s.pnl_long)}</span></span>
                  <span>short <span className={pnlColor(s.pnl_short)}>{formatUsd(s.pnl_short)}</span></span>
                  <span>{tps} TPs / {stops} stops</span>
                  <span>máx SOs {Math.max(s.sos_max_long, s.sos_max_short)}</span>
                </div>
                {cfg && (
                  <div className="mt-1 text-[9px] text-[color:var(--fg-muted)]">
                    first long {formatUsd(cfg.first_order_long_usd)} · first short {formatUsd(cfg.first_order_short_usd)} · alav {cfg.alavancagem}x
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Diagnóstico */}
      <Diagnostico result={result} portfolio={portfolio} scenario={scenario} />
    </section>
  );
}

function Stat({ label, value, sub, cor }: { label: string; value: string; sub?: string; cor?: string }) {
  return (
    <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-3">
      <div className="caps text-[9px] text-[color:var(--fg-secondary)]">{label}</div>
      <div className={`mt-1 font-display text-lg ${cor ?? "text-[color:var(--foreground)]"}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[10px] text-[color:var(--fg-muted)]">{sub}</div>}
    </div>
  );
}

function EquityChart({ curve, baseCapital }: { curve: number[]; baseCapital: number }) {
  const width = 100; // viewBox %
  const height = 40;
  if (curve.length === 0) return null;
  const min = Math.min(...curve, baseCapital);
  const max = Math.max(...curve, baseCapital);
  const range = max - min || 1;
  const points = curve
    .map((v, i) => `${((i / (curve.length - 1)) * width).toFixed(2)},${(height - ((v - min) / range) * height).toFixed(2)}`)
    .join(" ");
  const baseY = height - ((baseCapital - min) / range) * height;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-24 w-full" preserveAspectRatio="none">
      <line x1={0} x2={width} y1={baseY} y2={baseY} stroke="currentColor" strokeDasharray="0.5 0.5" strokeWidth={0.2} className="text-[color:var(--fg-muted)]" />
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={0.5} className="text-[color:var(--accent-gold)]" />
    </svg>
  );
}

function Diagnostico({ result, portfolio, scenario }: { result: BacktestResult; portfolio: PortfolioRow; scenario: Scenario }) {
  const linhas: { icone: "warn" | "ok" | "info"; texto: string }[] = [];
  const { totais } = result;

  if (!totais.sobreviveu) {
    linhas.push({
      icone: "warn",
      texto: `A persona não sobreviveu ao ${scenario.nome}: equity mínimo ${totais.equityMinPct.toFixed(1)}% do capital. Considere reduzir alavancagem, aumentar stop_loss_pct ou apertar o max_so.`,
    });
  } else if (totais.pnl_total < 0) {
    linhas.push({
      icone: "warn",
      texto: `Sobreviveu, mas perdeu ${formatUsd(Math.abs(totais.pnl_total))}. Em cenário de crise, essa persona tende a sangrar; se o objetivo é sobreviver, considere reduzir tamanho da first order.`,
    });
  } else {
    linhas.push({
      icone: "ok",
      texto: `A persona saiu com lucro de ${formatUsd(totais.pnl_total)} do ${scenario.nome}. Isso não garante o futuro — historicamente esse tipo de movimento é o mais brutal.`,
    });
  }

  if (portfolio.hedge_mode && totais.pnl_short < -Math.abs(totais.pnl_long) * 3 && scenario.direcao === "alta") {
    linhas.push({ icone: "info", texto: "Cenário de alta massacra o short: perda short = 3× ganho long. Considere DESLIGAR hedge em regime de pump nítido, ou reduzir o first_order_short." });
  }
  if (portfolio.hedge_mode && totais.pnl_long < -Math.abs(totais.pnl_short) * 3 && scenario.direcao === "queda") {
    linhas.push({ icone: "info", texto: "Queda em bloco escangalhou o long. Se você espera crash, aperta o first_order_long ou tira a moeda mais volátil do portfólio." });
  }

  if (totais.stops > totais.tps * 2) {
    linhas.push({ icone: "warn", texto: `Foram ${totais.stops} stops vs ${totais.tps} TPs — assimetria feia. O TP é ${(totais.stops / Math.max(1, totais.tps)).toFixed(1)}× menos frequente que o stop.` });
  }

  const maxSosGeral = Math.max(...result.simbolos.map((s) => Math.max(s.sos_max_long, s.sos_max_short)));
  if (maxSosGeral > 0) {
    linhas.push({ icone: "info", texto: `Máximo de safeties acionadas num ciclo: ${maxSosGeral}. Se bateu o teto do modo, a grade está apertada demais pra este cenário.` });
  }

  return (
    <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
      <div className="caps mb-2 text-[10px] text-[color:var(--fg-secondary)]">diagnóstico</div>
      <ul className="space-y-2">
        {linhas.map((l, i) => (
          <li key={i} className="flex gap-2 text-[12px] leading-relaxed">
            {l.icone === "warn" ? (
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[color:var(--loss)]" />
            ) : l.icone === "ok" ? (
              <Shield size={14} className="mt-0.5 shrink-0 text-[color:var(--profit)]" />
            ) : (
              <Zap size={14} className="mt-0.5 shrink-0 text-[color:var(--accent-gold)]" />
            )}
            <span className="text-[color:var(--foreground)]/85">{l.texto}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MatrixResultado({ batch }: { batch: { rows: Array<{ portfolio: PortfolioRow; results: Array<{ scenario: Scenario; result: BacktestResult }> }> } }) {
  // Ranking: soma de PnL em TODOS os cenários + contagem de sobrevivências.
  const ranking = batch.rows.map((row) => {
    const pnlTotal = row.results.reduce((a, r) => a + r.result.totais.pnl_total, 0);
    const sobreviveu = row.results.filter((r) => r.result.totais.sobreviveu).length;
    const capital = Number(row.portfolio.capital_usd);
    const roiMedio = capital > 0 ? (pnlTotal / row.results.length / capital) * 100 : 0;
    const piorEquity = Math.min(...row.results.map((r) => r.result.totais.equityMinPct));
    return { ...row, pnlTotal, sobreviveu, total: row.results.length, roiMedio, piorEquity };
  }).sort((a, b) => {
    // Ordena: primeiro por nº sobrevivências (desc), depois por PnL total (desc).
    if (b.sobreviveu !== a.sobreviveu) return b.sobreviveu - a.sobreviveu;
    return b.pnlTotal - a.pnlTotal;
  });

  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-[color:var(--border)] bg-[color:var(--card)]">
      <table className="w-full text-[11px]">
        <thead className="border-b border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40">
          <tr className="caps text-[9px] text-[color:var(--fg-muted)]">
            <th className="px-2 py-2 text-left">persona</th>
            <th className="px-2 py-2 text-center">sobrev.</th>
            <th className="px-2 py-2 text-right">pnl soma</th>
            <th className="px-2 py-2 text-right">pior equity</th>
            {batch.rows[0]?.results.map((r) => (
              <th key={r.scenario.key} className="px-2 py-2 text-center" title={r.scenario.nome}>
                {r.scenario.nome.split("—")[0].trim().slice(0, 10)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ranking.map((row) => (
            <tr key={row.portfolio.id} className="border-b border-[color:var(--hairline)] last:border-0">
              <td className="px-2 py-2">
                <div className="font-medium">{row.portfolio.nome}</div>
                <div className="text-[9px] text-[color:var(--fg-muted)]">{row.portfolio.modo}{row.portfolio.hedge_mode ? " · hedge" : ""}</div>
              </td>
              <td className="px-2 py-2 text-center">
                <span className={`mono font-medium ${row.sobreviveu === row.total ? "text-[color:var(--profit)]" : row.sobreviveu === 0 ? "text-[color:var(--loss)]" : "text-[color:var(--accent-gold)]"}`}>
                  {row.sobreviveu}/{row.total}
                </span>
              </td>
              <td className={`px-2 py-2 text-right mono ${pnlColor(row.pnlTotal)}`}>{formatUsd(row.pnlTotal)}</td>
              <td className={`px-2 py-2 text-right mono ${row.piorEquity < 50 ? "text-[color:var(--loss)]" : row.piorEquity < 80 ? "text-[color:var(--accent-gold)]" : "text-[color:var(--foreground)]"}`}>
                {row.piorEquity.toFixed(0)}%
              </td>
              {row.results.map((r) => {
                const surv = r.result.totais.sobreviveu;
                const pnl = r.result.totais.pnl_total;
                const bg = !surv
                  ? "bg-[color:var(--loss)]/20 text-[color:var(--loss)]"
                  : pnl >= 0
                  ? "bg-[color:var(--profit)]/15 text-[color:var(--profit)]"
                  : "bg-[color:var(--accent-gold)]/15 text-[color:var(--accent-gold)]";
                return (
                  <td key={r.scenario.key} className="px-1 py-1 text-center">
                    <div className={`rounded px-1.5 py-1 mono text-[10px] ${bg}`} title={`${r.scenario.nome}: ${surv ? "sobreviveu" : "MORREU"} · pnl ${formatUsd(pnl)} · equity min ${r.result.totais.equityMinPct.toFixed(0)}%`}>
                      {surv ? (pnl >= 0 ? "+" : "") + pnl.toFixed(0) : "☠"}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-[color:var(--hairline)] px-3 py-2 text-[10px] text-[color:var(--fg-muted)]">
        Verde = lucro · Dourado = perda mas sobreviveu · Vermelho ☠ = equity caiu abaixo de 30% (morte). Passa o mouse na célula pra ver detalhe.
      </div>
    </div>
  );
}
