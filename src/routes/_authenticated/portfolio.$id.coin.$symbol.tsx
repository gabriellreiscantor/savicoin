import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { ChevronLeft, Check, AlertTriangle, Info } from "lucide-react";
import { gradeTotalUsd, orcamentoMoeda, slTone, liquidacaoPct, type Estrategia, type MoedaConfig } from "@/lib/estrategias";
import { InfoTip, Helper } from "@/lib/glossary";
import { anatomiaLucro, type Perfil } from "@/lib/optimizer";
import { TP_FLOOR_PCT, tpBelowFloor } from "@/lib/validators";

export const Route = createFileRoute("/_authenticated/portfolio/$id/coin/$symbol")({
  ssr: false,
  component: CoinConfigPage,
});

function CoinConfigPage() {
  const { id, symbol } = Route.useParams();
  const navigate = useNavigate();

  const [cfg, setCfg] = useState<MoedaConfig | null>(null);
  const [estrategias, setEstrategias] = useState<Estrategia[]>([]);
  const [portfolio, setPortfolio] = useState<any>(null);
  const [minOrderUsd, setMinOrderUsd] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [atrPct1h, setAtrPct1h] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      const [pr, er, cr] = await Promise.all([
        supabase.from("portfolios").select("*").eq("id", id).maybeSingle(),
        supabase.from("config_estrategias").select("*"),
        supabase.from("moedas_config").select("*").eq("portfolio_id", id).eq("symbol", symbol).maybeSingle(),
      ]);
      setPortfolio(pr.data);
      setEstrategias((er.data ?? []) as Estrategia[]);
      if (cr.data) setCfg(cr.data as MoedaConfig);
      else setCfg({
        portfolio_id: id, symbol, posicao: "long+short", estrategia: "ai",
        first_order_long_usd: 4, first_order_short_usd: 4,
        alavancagem: 2, sl_usd: null, dobrar_long: false, dobrar_short: false,
      });

      // minOrderQty via Bitget + preço atual (mainnet como referência pública).
      try {
        const [ii, tk] = await Promise.all([
          fetch(`https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES&symbol=${symbol}`).then((r) => r.json()),
          fetch(`https://api.bitget.com/api/v2/mix/market/ticker?productType=USDT-FUTURES&symbol=${symbol}`).then((r) => r.json()),
        ]);
        const contract = (ii?.data ?? []).find((x: any) => x?.symbol === symbol) ?? ii?.data?.[0];
        const minQty = parseFloat(contract?.minTradeNum ?? "");
        const tickerRow = Array.isArray(tk?.data) ? tk.data[0] : tk?.data;
        const px = parseFloat(tickerRow?.lastPr ?? "");
        if (Number.isFinite(minQty) && Number.isFinite(px)) setMinOrderUsd(minQty * px);
      } catch { /* noop */ }

      // V3 · item 7 — ATR% 1h para exibir espaçamento adaptativo.
      try {
        const kr = await fetch(`https://api.bitget.com/api/v2/mix/market/candles?productType=USDT-FUTURES&symbol=${symbol}&granularity=1H&limit=30`).then((r) => r.json());
        const list: string[][] = kr?.data ?? [];
        // Bitget devolve ASC (mais antigo primeiro), diferente do Bybit v5 (DESC).
        const candles = list.map((c) => ({
          high: parseFloat(c[2]), low: parseFloat(c[3]), close: parseFloat(c[4]),
        }));
        if (candles.length >= 15) {
          const trs: number[] = [];
          for (let i = 1; i < candles.length; i++) {
            const c = candles[i], p = candles[i - 1];
            trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
          }
          const atr = trs.slice(-14).reduce((a, b) => a + b, 0) / 14;
          const lastClose = candles[candles.length - 1].close;
          if (atr > 0 && lastClose > 0) setAtrPct1h((atr / lastClose) * 100);
        }
      } catch { /* noop */ }
    })();
  }, [id, symbol]);

  const est = useMemo(() => estrategias.find((e) => e.estrategia === cfg?.estrategia), [estrategias, cfg?.estrategia]);
  const maxSoOverride = portfolio?.max_so_override != null ? Number(portfolio.max_so_override) : null;
  const orc = useMemo(() => (cfg && est ? orcamentoMoeda(cfg, est, maxSoOverride) : 0), [cfg, est, maxSoOverride]);
  const suggestedSl = useMemo(() => (orc > 0 ? Math.round(orc * 1.2 * 100) / 100 : null), [orc]);
  const slT = slTone(cfg?.sl_usd, orc);
  const liqPct = cfg ? liquidacaoPct(cfg.alavancagem) : 0;

  // V4 · item 9 — validações bloqueantes
  const tpAbaixoPiso = est ? tpBelowFloor(Number(est.tp_pct)) : false;
  const firstLongAbaixo = !!(cfg && minOrderUsd != null && cfg.posicao !== "short" && cfg.first_order_long_usd > 0 && cfg.first_order_long_usd < minOrderUsd);
  const firstShortAbaixo = !!(cfg && minOrderUsd != null && cfg.posicao !== "long" && cfg.first_order_short_usd > 0 && cfg.first_order_short_usd < minOrderUsd);
  const bloqueadoSalvar = tpAbaixoPiso || firstLongAbaixo || firstShortAbaixo;

  function upd<K extends keyof MoedaConfig>(k: K, v: MoedaConfig[K]) {
    setCfg((c) => c ? { ...c, [k]: v } : c);
  }

  async function salvar() {
    if (!cfg) return;
    setSaving(true);
    try {
      const payload = { ...cfg, portfolio_id: id, symbol };
      const { error } = await supabase.from("moedas_config").upsert(payload, { onConflict: "portfolio_id,symbol" });
      if (error) throw error;
      toast.success("Configuração salva");
      navigate({ to: "/portfolio/$id", params: { id } });
    } catch (e: any) {
      toast.error(e.message);
    } finally { setSaving(false); }
  }

  if (!cfg || !est) return <div className="h-40 rounded-[14px] shimmer" />;

  return (
    <div className="space-y-4">
      <button onClick={() => navigate({ to: "/portfolio/$id", params: { id } })}
        className="flex items-center gap-1 text-xs text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]">
        <ChevronLeft size={14} /> {portfolio?.nome ?? "portfólio"}
      </button>

      <header className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
        <div className="flex items-baseline justify-between">
          <h1 className="mono text-lg">{symbol}</h1>
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">configuração da moeda</span>
        </div>
        <div className="mt-2 text-[11px] text-[color:var(--fg-secondary)] flex items-center flex-wrap gap-1">
          <span>tamanho mínimo da ordem:</span>
          <span className="mono text-[color:var(--foreground)]">{minOrderUsd != null ? `~$${minOrderUsd.toFixed(2)}` : "—"}</span>
          <InfoTip text="Menor ordem que a Bybit aceita nesta moeda. Sua 1ª ordem precisa ser maior que isso." />
        </div>
      </header>

      <Section title="posição">
        <Segmented
          options={[
            { key: "long+short", label: "Long e Short" },
            { key: "long", label: "Só Long" },
            { key: "short", label: "Só Short" },
          ]}
          value={cfg.posicao}
          onChange={(v) => upd("posicao", v as any)}
        />
      </Section>

      <Section title="estratégia" hint="Multiplicadores replicam o comportamento observável do CoinTech2u — os valores exatos do servidor deles não são públicos.">
        <div className="grid gap-2">
          {estrategias.map((e) => {
            const sel = cfg.estrategia === e.estrategia;
            return (
              <button key={e.estrategia} onClick={() => upd("estrategia", e.estrategia)}
                className={`flex items-center justify-between rounded-[10px] border py-3 px-4 text-left transition ${sel ? "border-[color:var(--accent-gold)]" : "border-[color:var(--border)] hover:border-[color:var(--border-strong)]"}`}
                style={sel ? { background: "rgba(227,179,76,0.06)" } : undefined}
              >
                <div>
                  <div className="caps text-[12px]">{e.label}</div>
                  <div className="mt-0.5 mono text-[10px] text-[color:var(--fg-secondary)]">
                    {e.camadas} camadas · vol ×{e.mult_volume} · desv ×{e.mult_desvio} · tp {e.tp_pct}% · {e.lados}
                  </div>
                </div>
                {sel && <Check size={14} strokeWidth={3} className="text-[color:var(--accent-gold)]" />}
              </button>
            );
          })}
        </div>
      </Section>

      {/* V3 · items 3 + 7 — piso de TP + espaçamento adaptativo por volatilidade */}
      <Section title="dinâmica do ciclo" hint="Como as taxas e a volatilidade da moeda impactam esta estratégia agora.">
        {(() => {
          const tpPct = Number(est.tp_pct);
          // Piso taker (mercado): 4 × (0.055 ida + 0.055 volta) = 0.44%. Maker: 0.16%.
          const pisoTaker = 0.44;
          const pisoMaker = 0.16;
          const abaixoTaker = tpPct < pisoTaker;
          // Lucro líquido estimado por ciclo (taker, sem funding): TP - 2× 0.055%.
          const liqPctTaker = tpPct - 0.11;
          const desvioBase = Number(est.desvio_pct);
          const desvioEfetivo = atrPct1h != null ? Math.max(desvioBase, 0.8 * atrPct1h) : desvioBase;
          const adaptado = atrPct1h != null && desvioEfetivo > desvioBase + 0.01;
          return (
            <>
              <Row label="tp da estratégia">
                <span className="mono text-sm">{tpPct.toFixed(2)}%</span>
              </Row>
              <Row label="piso maker / taker">
                <span className="mono text-sm text-[color:var(--fg-secondary)]">
                  {pisoMaker.toFixed(2)}% / {pisoTaker.toFixed(2)}%
                </span>
              </Row>
              <Row label="lucro líq. estimado / ciclo (taker)">
                <span className={`mono text-sm ${liqPctTaker <= 0 ? "text-[color:var(--loss)]" : ""}`}>
                  {liqPctTaker >= 0 ? "≈ " : ""}{liqPctTaker.toFixed(2)}%
                </span>
              </Row>
              <Row label="espaçamento configurado">
                <span className="mono text-sm">{desvioBase.toFixed(2)}%</span>
              </Row>
              <Row label="espaçamento efetivo (atr 1h)">
                <span className={`mono text-sm ${adaptado ? "text-[color:var(--accent-gold)]" : "text-[color:var(--fg-secondary)]"}`}>
                  {atrPct1h != null ? `${desvioEfetivo.toFixed(2)}%` : "—"}
                </span>
              </Row>
              <Helper>
                O engine usa <span className="mono">max(config, 0.8 × ATR% 1h)</span>. Moeda calma
                mantém a grade configurada; moeda nervosa abre a grade automaticamente.
              </Helper>
              {abaixoTaker && (
                <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 p-2.5 text-[11px] text-[color:var(--loss)]">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <span>
                    Com execução taker (a mercado), este TP fica abaixo do piso de {pisoTaker.toFixed(2)}%.
                    As taxas consomem a maior parte do lucro por ciclo. Só compensa com execução maker (limit).
                  </span>
                </div>
              )}
            </>
          );
        })()}
      </Section>


      <Section title="tamanho da 1ª ordem" hint="Tamanho da entrada inicial de cada ciclo, em dólares. Precisa ser maior que o mínimo da Bybit.">
        <Row label="LONG (USDT)" disabled={cfg.posicao === "short"}>
          <NumberInput value={cfg.first_order_long_usd} step={0.5} min={1} onChange={(v) => upd("first_order_long_usd", v)} />
        </Row>
        <Row label="SHORT (USDT)" disabled={cfg.posicao === "long"}>
          <NumberInput value={cfg.first_order_short_usd} step={0.5} min={1} onChange={(v) => upd("first_order_short_usd", v)} />
        </Row>
        <Helper>Cada camada seguinte cresce conforme o multiplicador da estratégia.</Helper>
      </Section>

      <Section title="alavancagem" hint="Multiplica a exposição em relação à margem. Aumenta lucro por ciclo e o risco de liquidação.">
        <div className="flex items-center gap-3 flex-wrap">
          <Stepper value={cfg.alavancagem} min={1} max={10} onChange={(v) => upd("alavancagem", v)} />
          <div className="mono text-[11px] text-[color:var(--fg-secondary)]">
            liquidação estimada ≈ {liqPct.toFixed(1)}% do preço médio
          </div>
        </div>
        <Helper>
          Em {cfg.alavancagem}x, uma queda de ~{liqPct.toFixed(1)}% do preço médio liquida a posição na camada máxima.
        </Helper>
        {cfg.alavancagem >= 5 && (
          <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold-soft)] p-2.5 text-[11px] text-[color:var(--accent-gold)]">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span>Acima de 5x, o robô fica próximo da liquidação em movimentos comuns de mercado.</span>
          </div>
        )}
      </Section>

      <Section title="stop loss (por moeda)" hint="Compare com o orçamento da grade. Stop muito acima disso só age depois do estrago — proteção de fachada.">
        <div className="flex items-center gap-3 flex-wrap">
          <NumberInput value={cfg.sl_usd ?? 0} step={1} min={0} onChange={(v) => upd("sl_usd", v > 0 ? v : null)} />
          <SlIndicator tone={slT} slUsd={cfg.sl_usd} orc={orc} />
        </div>
        <Helper>
          Orçamento da grade neste lado: <span className="mono">${orc.toFixed(2)}</span>. SL menor que a grade limita a perda por ciclo.
        </Helper>
        {suggestedSl != null && (
          <button className="mt-2 text-[11px] text-[color:var(--accent-gold)] underline underline-offset-2"
            onClick={() => upd("sl_usd", suggestedSl)}>
            usar sugerido: ${suggestedSl}
          </button>
        )}
      </Section>

      <Section title="dobrar 1ª ordem (recuperação)" hint="Após um SL naquele lado, o próximo ciclo abre com 1ª ordem em dobro. Volta ao normal após um TP.">
        <Row label="LONG" disabled={cfg.posicao === "short"}>
          <PillSwitch value={cfg.dobrar_long} onChange={(v) => upd("dobrar_long", v)} />
        </Row>
        <Row label="SHORT" disabled={cfg.posicao === "long"}>
          <PillSwitch value={cfg.dobrar_short} onChange={(v) => upd("dobrar_short", v)} />
        </Row>
        <Helper>Recupera mais rápido E afunda mais rápido. Dobra o orçamento de pior caso daquele lado.</Helper>
        {(cfg.dobrar_long || cfg.dobrar_short) && (
          <div className="mt-3 rounded-[8px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 p-2.5 text-[11px] text-[color:var(--loss)]">
            Com recuperação ativa, um único stop faz o próximo ciclo abrir com o dobro de risco.
          </div>
        )}
      </Section>

      <Section title="orçamento de pior caso" hint="Soma de todas as camadas se o preço andar todo contra o ciclo. Precisa caber no capital do portfólio.">
        <div className="flex items-baseline justify-between">
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{cfg.posicao}</span>
          <span className="mono text-2xl">${orc.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
        </div>
        {cfg.posicao !== "short" && (
          <div className="mt-2 mono text-[11px] text-[color:var(--fg-muted)]">
            long: ${gradeTotalUsd(cfg.first_order_long_usd, est, cfg.dobrar_long, maxSoOverride).toFixed(2)}
          </div>
        )}
        {cfg.posicao !== "long" && (
          <div className="mono text-[11px] text-[color:var(--fg-muted)]">
            short: ${gradeTotalUsd(cfg.first_order_short_usd, est, cfg.dobrar_short, maxSoOverride).toFixed(2)}
          </div>
        )}
      </Section>

      <Section title="anatomia do lucro (desta moeda)" hint="Estimativa mensal desta moeda isolada, dado o tamanho da 1ª ordem, a estratégia escolhida e o capital do portfólio. Ordem de grandeza, não previsão.">
        {(() => {
          const first = Math.max(cfg.first_order_long_usd || 0, cfg.first_order_short_usd || 0) || 1;
          const perfil: Perfil = Number(est.camadas) <= 6 ? "conservador" : "moderado";
          const banca = Number(portfolio?.capital_usd ?? 0) || first * 20;
          const hedge = cfg.posicao === "long+short";
          const a = anatomiaLucro(first, perfil, 1, banca, hedge);
          const fmt = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
          return (
            <>
              <Row label="tp direto (1ª ordem)"><span className="mono text-sm">{fmt(a.tp_direto_usd)}</span></Row>
              <Row label="tp após camadas"><span className="mono text-sm">{fmt(a.tp_camadas_min)} – {fmt(a.tp_camadas_max)}</span></Row>
              <Row label="perda por stop"><span className="mono text-sm text-[color:var(--loss)]">−{fmt(a.stop_usd)}</span></Row>
              <Row label="ciclos estimados / mês"><span className="mono text-sm">{Math.round(a.ciclos_mes)}</span></Row>
              <Row label="lucro bruto / mês"><span className="mono text-sm">{fmt(a.lucro_bruto)}</span></Row>
              <Row label="perdas / mês"><span className="mono text-sm text-[color:var(--loss)]">−{fmt(a.perda_bruta)}</span></Row>
              <Row label="taxas / mês"><span className="mono text-sm text-[color:var(--fg-secondary)]">−{fmt(a.taxas)}</span></Row>
              <Row label="resultado líq. / mês">
                <span className={`mono text-base ${a.resultado >= 0 ? "text-[color:var(--profit)]" : "text-[color:var(--loss)]"}`}>
                  {a.resultado >= 0 ? "+" : ""}{fmt(a.resultado)} ({a.resultado_pct_banca >= 0 ? "+" : ""}{a.resultado_pct_banca.toFixed(2)}% da banca)
                </span>
              </Row>
              <Helper>
                Baseado em freq. típica (70% tp direto · 28% tp c/ camadas · 2% stop) e taxa maker 0.02% por lado.
                Mercado em tendência forte muda a distribuição — veja o card "O que a simulação mostrou".
              </Helper>
            </>
          );
        })()}
      </Section>


      {(tpAbaixoPiso || firstLongAbaixo || firstShortAbaixo) && (
        <div className="rounded-[10px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 p-3 text-[11px] text-[color:var(--loss)] space-y-1 flex flex-col gap-1">
          {tpAbaixoPiso && (
            <div className="flex items-start gap-2"><AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>TP da estratégia ({est?.tp_pct}%) abaixo do piso {TP_FLOOR_PCT}% (2× custos). Escolha outra estratégia.</span>
            </div>
          )}
          {firstLongAbaixo && (
            <div className="flex items-start gap-2"><AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>1ª ordem LONG (${cfg?.first_order_long_usd}) abaixo do mínimo (~${minOrderUsd?.toFixed(2)}) desta moeda.</span>
            </div>
          )}
          {firstShortAbaixo && (
            <div className="flex items-start gap-2"><AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>1ª ordem SHORT (${cfg?.first_order_short_usd}) abaixo do mínimo (~${minOrderUsd?.toFixed(2)}) desta moeda.</span>
            </div>
          )}
        </div>
      )}

      <button onClick={salvar} disabled={saving || bloqueadoSalvar}
        className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px disabled:opacity-40 disabled:cursor-not-allowed">
        {saving ? "Salvando..." : bloqueadoSalvar ? "Corrija os avisos acima" : "Salvar configuração"}
      </button>

      <p className="pb-8 text-center text-[10px] text-[color:var(--fg-muted)]">
        Trading alavancado envolve risco de perda total. DRY RUN por padrão — configure com cautela antes de habilitar live.
      </p>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
      <div className="flex items-center gap-1.5">
        <h2 className="caps text-[12px]">{title}</h2>
        {hint && <span title={hint}><Info size={11} className="text-[color:var(--fg-muted)]" /></span>}
      </div>
      <div className="mt-3 space-y-2">{children}</div>
    </section>
  );
}

function Row({ label, children, disabled }: { label: string; children: React.ReactNode; disabled?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 border-b border-[color:var(--hairline)] py-2 last:border-0 ${disabled ? "opacity-40 pointer-events-none" : ""}`}>
      <span className="caps text-[10px] text-[color:var(--fg-secondary)]">{label}</span>
      <div>{children}</div>
    </div>
  );
}

function Segmented({ options, value, onChange }: { options: { key: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1.5 rounded-[10px] border border-[color:var(--border)] p-1">
      {options.map((o) => {
        const sel = value === o.key;
        return (
          <button key={o.key} onClick={() => onChange(o.key)}
            className={`rounded-[7px] py-2 caps text-[10px] transition ${sel ? "bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)]" : "text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function NumberInput({ value, onChange, step = 1, min = 0 }: { value: number; onChange: (v: number) => void; step?: number; min?: number }) {
  return (
    <input type="number" value={value} step={step} min={min}
      onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      className="mono w-32 rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-1.5 text-right text-sm outline-none focus:border-[color:var(--accent-gold)]" />
  );
}

function Stepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="inline-flex items-center rounded-[10px] border border-[color:var(--border)]">
      <button onClick={() => onChange(Math.max(min, value - 1))} className="px-3 py-1.5 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">−</button>
      <span className="mono w-12 text-center text-sm">{value}x</span>
      <button onClick={() => onChange(Math.min(max, value + 1))} className="px-3 py-1.5 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">+</button>
    </div>
  );
}

function PillSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)}
      className={`relative h-6 w-11 rounded-full transition ${value ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--surface-muted)]"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-[color:var(--background)] transition-all ${value ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function SlIndicator({ tone, slUsd, orc }: { tone: "safe" | "warn" | "danger" | "empty"; slUsd: number | null; orc: number }) {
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
