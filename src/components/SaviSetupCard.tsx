import { useState } from "react";
import { toast } from "sonner";
import { gerarSetup, type SetupResult, MAX_GRID_PCT, SAVISETUP_ESTRATEGIAS } from "@/lib/savisetup";
import { simular, type PortfolioSimConfig, type BacktestResult } from "@/lib/backtest-engine";
import { SCENARIOS } from "@/lib/backtest-scenarios";
import { Zap, Check, AlertTriangle, Play } from "lucide-react";

// Card SaviSetup: encapsula input capital+motor, gerar, preview, backtest, aplicar.
// Emite `onApply(setup)` para o wizard pai popular seu estado e ir pro step 3.

export type SaviBacktestSummary = {
  cenariosRodados: number;
  sobreviveuEm: number;
  pnlMedio: number;
  piorEquityPct: number;
};

interface Props {
  onApply: (setup: SetupResult) => void;
  initialCapital?: number;
}

export function SaviSetupCard({ onApply, initialCapital = 1000 }: Props) {
  const [capital, setCapital] = useState<number>(initialCapital);
  const [motor, setMotor] = useState<"spot" | "perp1x">("perp1x");
  const [result, setResult] = useState<SetupResult | null>(null);
  const [bt, setBt] = useState<SaviBacktestSummary | null>(null);
  const [rodando, setRodando] = useState(false);

  function gerar() {
    setBt(null);
    const r = gerarSetup({ capitalUsd: capital, motor });
    setResult(r);
    if (!r.valido) toast.error(r.motivoInvalido ?? "Setup inválido");
  }

  async function rodarBacktest() {
    if (!result?.valido) return;
    setRodando(true);
    try {
      const est = SAVISETUP_ESTRATEGIAS[result.estrategia as keyof typeof SAVISETUP_ESTRATEGIAS];
      const cfg: PortfolioSimConfig = {
        capital_usd: capital,
        hedge_mode: result.hedge,
        stop_loss_pct: 6, // engine real usa sl_usd por moeda; aqui aproxima 6%
        modo: {
          max_so: Number(est.camadas) - 1,
          base_pct: 1,
          desvio_pct: Number(est.desvio_pct ?? 1),
          mult_desvio: Number(est.mult_desvio ?? 1.3),
          mult_volume: Number(est.mult_volume),
          tp_pct: 1.0,
        },
        moedas: result.moedas.map((m) => ({
          symbol: m.symbol,
          first_order_long_usd: m.firstOrderUsd,
          first_order_short_usd: m.firstOrderUsd,
          alavancagem: 1,
          posicao: result.hedge ? "long+short" : (motor === "spot" ? "long" : "long"),
          dobrar_long: false,
          dobrar_short: false,
        })),
        guards: {
          equity_guard_cut_loss_usd: capital * (result.guards.equityGuardPct / 100),
          perda_maxima_dia_usd: capital * (result.guards.perdaDiaPct / 100),
        },
      };
      // Roda 3 cenários (rápido).
      const escolhidos = SCENARIOS.slice(0, 3);
      const resultados: BacktestResult[] = escolhidos.map((s) => simular(cfg, s.precos, s.altBeta));
      const sobreviveu = resultados.filter((r) => r.totais.sobreviveu).length;
      const pnl = resultados.reduce((acc, r) => acc + r.totais.pnl_total, 0) / resultados.length;
      const pior = Math.min(...resultados.map((r) => r.totais.equityMinPct));
      setBt({ cenariosRodados: resultados.length, sobreviveuEm: sobreviveu, pnlMedio: pnl, piorEquityPct: pior });
    } finally {
      setRodando(false);
    }
  }

  const barPct = result?.valido ? Math.min(100, result.pctCapitalEmGrade) : 0;
  const barColor = barPct <= 40 ? "var(--accent-gold)" : "var(--loss)";

  return (
    <div className="rounded-[14px] border p-5"
      style={{ borderColor: "rgba(227,179,76,0.4)", background: "rgba(227,179,76,0.04)" }}>
      <div className="flex items-center gap-2">
        <Zap size={14} className="text-[color:var(--accent-gold)]" />
        <h2 className="caps text-[12px] text-[color:var(--accent-gold)]">SaviSetup · configuração automática</h2>
      </div>
      <p className="mt-1 text-[11px] text-[color:var(--fg-secondary)]">
        Informe capital + motor. O SaviSetup calcula moedas, first orders, estratégia e guards respeitando 40% em grade / 60% de margem livre.
      </p>

      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        <div>
          <label className="caps text-[10px] text-[color:var(--fg-secondary)]">capital (usd)</label>
          <input type="number" min={100} value={capital === 0 ? "" : capital}
            onChange={(e) => setCapital(Number(e.target.value) || 0)}
            className="mono mt-1 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-sm outline-none focus:border-[color:var(--accent-gold)]" />
        </div>
        <div>
          <label className="caps text-[10px] text-[color:var(--fg-secondary)]">motor</label>
          <div className="mt-1 flex gap-1">
            {(["spot", "perp1x"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMotor(m)}
                className={`rounded-[6px] border px-3 py-2 caps text-[10px] transition ${motor === m ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"}`}
                style={motor === m ? { background: "rgba(227,179,76,0.08)" } : undefined}>
                {m === "spot" ? "spot (só long)" : "perp 1x (hedge)"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <button type="button" onClick={gerar} disabled={capital < 10}
        className="mt-3 w-full rounded-[8px] bg-[color:var(--accent-gold)] py-2 font-display text-[12px] text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] disabled:opacity-40">
        Gerar setup
      </button>

      {result && !result.valido && (
        <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 p-3 text-[11px] text-[color:var(--loss)]">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <div>{result.motivoInvalido}</div>
        </div>
      )}

      {result?.valido && (
        <div className="mt-4 space-y-3">
          {/* Estratégia + hedge badge */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-sm border border-[color:var(--accent-gold)] bg-[color:var(--accent-gold)]/10 px-2 py-0.5 caps text-[10px] text-[color:var(--accent-gold)]">
              {result.estrategia}
            </span>
            <span className={`rounded-sm border px-2 py-0.5 caps text-[10px] ${result.hedge ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"}`}>
              {result.hedge ? "hedge" : "solo"}
            </span>
            <span className="text-[color:var(--fg-secondary)]">
              {result.moedas.length} moeda(s)
            </span>
          </div>

          {/* Budget bar */}
          <div>
            <div className="flex justify-between text-[11px] text-[color:var(--fg-secondary)]">
              <span>grade cheia</span>
              <span className="mono">${result.custoGradeTotal.toLocaleString("en-US", { maximumFractionDigits: 0 })} · {result.pctCapitalEmGrade}% do capital</span>
            </div>
            <div className="mt-1 relative h-2 rounded-full bg-[color:var(--surface-muted)] overflow-hidden">
              <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${barPct}%`, background: barColor }} />
              <div className="absolute inset-y-0 w-px bg-[color:var(--foreground)]/60" style={{ left: `${MAX_GRID_PCT * 100}%` }} />
            </div>
            <div className="mt-1 flex justify-between text-[10px] mono text-[color:var(--fg-muted)]">
              <span>0</span><span>limite {MAX_GRID_PCT * 100}%</span><span>100%</span>
            </div>
            <div className="mt-1 text-[11px] text-[color:var(--fg-secondary)]">
              margem livre: <span className="mono text-[color:var(--foreground)]">${result.margemLivre.toLocaleString("en-US", { maximumFractionDigits: 0 })}</span>
            </div>
          </div>

          {/* Coin table */}
          <div className="rounded-[8px] border border-[color:var(--border)] overflow-hidden">
            <table className="w-full text-[11px]">
              <thead className="bg-[color:var(--surface-muted)] text-[10px] caps text-[color:var(--fg-muted)]">
                <tr>
                  <th className="px-2 py-1.5 text-left">moeda</th>
                  <th className="px-2 py-1.5 text-right">1ª ordem</th>
                  <th className="px-2 py-1.5 text-right">stop loss</th>
                </tr>
              </thead>
              <tbody className="mono">
                {result.moedas.map((m) => (
                  <tr key={m.symbol} className="border-t border-[color:var(--hairline)]">
                    <td className="px-2 py-1.5">{m.symbol.replace("USDT", "")}</td>
                    <td className="px-2 py-1.5 text-right">${m.firstOrderUsd.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right text-[color:var(--fg-secondary)]">${m.stopLossUsd.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Guards */}
          <div className="text-[11px] text-[color:var(--fg-secondary)] mono">
            equity {result.guards.equityGuardPct}% · profit {result.guards.profitGuardPct}% · perda/dia {result.guards.perdaDiaPct}%
          </div>

          {/* Avisos */}
          {result.avisos.length > 0 && (
            <ul className="text-[10px] text-[color:var(--accent-gold)] space-y-0.5">
              {result.avisos.map((a, i) => <li key={i}>• {a}</li>)}
            </ul>
          )}

          {/* Backtest */}
          <div className="rounded-[8px] border border-[color:var(--border)] p-3">
            <div className="flex items-center justify-between">
              <div className="caps text-[10px] text-[color:var(--fg-secondary)]">backtest do setup</div>
              <button type="button" onClick={rodarBacktest} disabled={rodando}
                className="inline-flex items-center gap-1 rounded-[6px] border border-[color:var(--border)] px-2 py-1 text-[10px] caps text-[color:var(--fg-secondary)] hover:text-[color:var(--accent-gold)] hover:border-[color:var(--accent-gold)]">
                <Play size={10} /> {rodando ? "rodando..." : bt ? "rodar de novo" : "rodar"}
              </button>
            </div>
            {bt && (
              <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] mono">
                <div>
                  <div className="text-[10px] caps text-[color:var(--fg-muted)]">sobreviveu</div>
                  <div>{bt.sobreviveuEm}/{bt.cenariosRodados}</div>
                </div>
                <div>
                  <div className="text-[10px] caps text-[color:var(--fg-muted)]">pnl médio</div>
                  <div className={bt.pnlMedio >= 0 ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}>
                    ${bt.pnlMedio.toFixed(0)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] caps text-[color:var(--fg-muted)]">pior equity</div>
                  <div>{bt.piorEquityPct.toFixed(0)}%</div>
                </div>
              </div>
            )}
          </div>

          {/* Aplicar */}
          <button type="button" onClick={() => onApply(result)} disabled={!bt}
            className="w-full inline-flex items-center justify-center gap-2 rounded-[8px] bg-[color:var(--accent-gold)] py-2.5 font-display text-[12px] text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] disabled:opacity-40 disabled:cursor-not-allowed">
            <Check size={12} /> {bt ? "Aplicar e revisar no wizard" : "Rode o backtest para habilitar"}
          </button>
          {!bt && (
            <p className="text-[10px] text-[color:var(--fg-muted)] text-center">
              O backtest é obrigatório antes de aplicar (transparência &gt; caixa-preta).
            </p>
          )}
        </div>
      )}
    </div>
  );
}
