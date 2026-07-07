import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { MODOS_META } from "@/lib/modos";
import { ChevronLeft } from "lucide-react";

export const Route = createFileRoute("/_authenticated/new")({
  ssr: false,
  component: NewPortfolioWizard,
});

type Modo = { modo: string; base_pct: number; max_so: number; desvio_pct: number; mult_desvio: number; mult_volume: number; tp_pct: number };
type CoinSet = { key: string; label: string; symbols: string[]; descricao: string | null };
type Preset = {
  key: string; label: string; descricao: string | null;
  capital_usd: number; modo: string; coin_set_key: string;
  base_pct_override: number | null; max_so_override: number | null; tp_pct_override: number | null;
  stop_loss_pct: number; equity_guard_pct: number; profit_guard_pct: number; perda_maxima_dia_pct: number;
  hedge_mode: boolean; ordem_ui: number;
};

function calcPiorCaso(capital: number, base_pct: number, max_so: number, mult_volume: number, nCoins: number, hedge: boolean): number {
  let sum = capital * (base_pct / 100);
  for (let i = 1; i <= max_so; i++) sum += capital * (base_pct / 100) * Math.pow(mult_volume, i);
  return sum * nCoins * (hedge ? 2 : 1);
}

function NewPortfolioWizard() {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [modos, setModos] = useState<Modo[]>([]);
  const [coinSets, setCoinSets] = useState<CoinSet[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);

  const [presetKey, setPresetKey] = useState<string>("");
  const [nome, setNome] = useState("");
  const [capital, setCapital] = useState<number>(1000);
  const [modo, setModo] = useState<string>("moderado");
  const [coinSetKey, setCoinSetKey] = useState<string>("majors");
  const [customCoins, setCustomCoins] = useState("BTCUSDT,ETHUSDT");
  const [useCustom, setUseCustom] = useState(false);
  const [hedgeMode, setHedgeMode] = useState(false);
  const [cutLossPct, setCutLossPct] = useState(70);
  const [profitPct, setProfitPct] = useState(130);
  const [perdaDiaPct, setPerdaDiaPct] = useState(7);
  const [stopLossPct, setStopLossPct] = useState(6);

  const [basePctOv, setBasePctOv] = useState<number | null>(null);
  const [maxSoOv, setMaxSoOv] = useState<number | null>(null);
  const [tpPctOv, setTpPctOv] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      const [m, c, p] = await Promise.all([
        supabase.from("config_modos").select("*"),
        supabase.from("coin_sets").select("*").order("key"),
        supabase.from("presets").select("*").order("ordem_ui"),
      ]);
      setModos((m.data ?? []) as Modo[]);
      setCoinSets((c.data ?? []) as CoinSet[]);
      setPresets((p.data ?? []) as Preset[]);
    })();
  }, []);

  function aplicarPreset(pk: string) {
    setPresetKey(pk);
    if (pk === "custom") { setUseCustom(false); return; }
    const p = presets.find((x) => x.key === pk);
    if (!p) return;
    setCapital(Number(p.capital_usd));
    setModo(p.modo);
    setCoinSetKey(p.coin_set_key);
    setUseCustom(false);
    setHedgeMode(p.hedge_mode);
    setStopLossPct(Number(p.stop_loss_pct));
    setCutLossPct(Number(p.equity_guard_pct));
    setProfitPct(Number(p.profit_guard_pct));
    setPerdaDiaPct(Number(p.perda_maxima_dia_pct));
    setBasePctOv(p.base_pct_override != null ? Number(p.base_pct_override) : null);
    setMaxSoOv(p.max_so_override != null ? Number(p.max_so_override) : null);
    setTpPctOv(p.tp_pct_override != null ? Number(p.tp_pct_override) : null);
    if (!nome) setNome(p.label.split("·")[0].trim());
  }

  const modoObj = modos.find((m) => m.modo === modo);
  const symbols = useCustom
    ? customCoins.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
    : (coinSets.find((c) => c.key === coinSetKey)?.symbols ?? []);
  const effBase = basePctOv ?? modoObj?.base_pct ?? 0;
  const effMaxSo = maxSoOv ?? modoObj?.max_so ?? 0;
  const piorCaso = modoObj ? calcPiorCaso(capital, effBase, effMaxSo, modoObj.mult_volume, symbols.length, hedgeMode) : 0;
  const excede = piorCaso > capital;

  async function salvar() {
    setSaving(true);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) throw new Error("Sem sessão");
      const { data: p, error } = await supabase.from("portfolios").insert({
        user_id: user.user.id,
        nome, capital_usd: capital, modo,
        preset_key: presetKey && presetKey !== "custom" ? presetKey : null,
        hedge_mode: hedgeMode,
        base_pct_override: basePctOv,
        max_so_override: maxSoOv,
        tp_pct_override: tpPctOv,
        stop_loss_pct: stopLossPct,
        equity_guard_cut_loss_usd: capital * (cutLossPct / 100),
        profit_guard_transfer_at_usd: capital * (profitPct / 100),
        perda_maxima_dia_usd: capital * (perdaDiaPct / 100),
      }).select().single();
      if (error) throw error;
      const rows = hedgeMode
        ? symbols.flatMap((symbol) => ([
            { portfolio_id: p.id, symbol, lado_hint: "long" },
            { portfolio_id: p.id, symbol, lado_hint: "short" },
          ]))
        : symbols.map((symbol) => ({ portfolio_id: p.id, symbol, lado_hint: "auto" }));
      const { error: e2 } = await supabase.from("moedas_estado").insert(rows);
      if (e2) throw e2;
      toast.success(`Portfólio criado em DRY RUN${hedgeMode ? " (hedge)" : ""}`);
      navigate({ to: "/portfolio/$id", params: { id: p.id } });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <button onClick={() => step === 1 ? navigate({ to: "/dashboard" }) : setStep((step - 1) as any)}
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft size={16} /> Voltar
      </button>

      <div className="flex gap-1">
        {[1, 2, 3].map((n) => (
          <div key={n} className={`h-1 flex-1 rounded ${n <= step ? "bg-primary" : "bg-border"}`} />
        ))}
      </div>

      {step === 1 && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-5">
          <h2 className="text-lg font-semibold">Preset</h2>
          <p className="text-xs text-muted-foreground">Escolha uma faixa de capital baseada nas tabelas CoinTech2u adaptadas (alavancagem 2-3x, não 20x).</p>
          <div className="grid gap-2">
            {presets.map((p) => (
              <button key={p.key} onClick={() => aplicarPreset(p.key)}
                className={`rounded-lg border p-3 text-left transition ${presetKey === p.key ? "border-primary bg-primary/5" : "border-border hover:border-border/80"}`}>
                <div className="font-semibold">{p.label}</div>
                <div className="text-xs text-muted-foreground">{p.descricao}</div>
              </button>
            ))}
            <button onClick={() => aplicarPreset("custom")}
              className={`rounded-lg border p-3 text-left transition ${presetKey === "custom" ? "border-primary bg-primary/5" : "border-border hover:border-border/80"}`}>
              <div className="font-semibold">Custom</div>
              <div className="text-xs text-muted-foreground">Configuração livre — escolha modo, moedas e guards manualmente.</div>
            </button>
          </div>

          <div>
            <label className="text-xs text-muted-foreground">Nome</label>
            <input value={nome} onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Portfolio Principal"
              className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Capital (USD)</label>
            <input type="number" min={10} value={capital} onChange={(e) => setCapital(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular font-mono outline-none focus:border-primary" />
          </div>
          <button disabled={!nome || capital < 10 || !presetKey} onClick={() => setStep(2)}
            className="w-full rounded-md bg-primary py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-40">
            Continuar
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">Modo</h2>
            <div className="mt-3 grid gap-2">
              {MODOS_META.map((m) => (
                <button key={m.key} onClick={() => setModo(m.key)}
                  className={`rounded-lg border p-3 text-left transition ${modo === m.key ? "border-primary bg-primary/5" : "border-border hover:border-border/80"}`}>
                  <div className={`font-semibold ${m.color}`}>{m.label}</div>
                  <div className="text-xs text-muted-foreground">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">Moedas</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {coinSets.map((c) => (
                <button key={c.key} onClick={() => { setCoinSetKey(c.key); setUseCustom(false); }}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium ${!useCustom && coinSetKey === c.key ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                  {c.label}
                </button>
              ))}
              <button onClick={() => setUseCustom(true)}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium ${useCustom ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                Custom
              </button>
            </div>
            {useCustom ? (
              <textarea value={customCoins} onChange={(e) => setCustomCoins(e.target.value)}
                rows={3}
                className="mt-3 w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular font-mono outline-none focus:border-primary"
                placeholder="BTCUSDT,ETHUSDT,SOLUSDT" />
            ) : (
              <>
                <p className="mt-2 text-xs text-muted-foreground">{coinSets.find((c) => c.key === coinSetKey)?.descricao}</p>
                <div className="mt-3 flex flex-wrap gap-1 text-xs">
                  {symbols.map((c) => (
                    <span key={c} className="rounded bg-muted px-2 py-0.5 font-mono">{c}</span>
                  ))}
                </div>
              </>
            )}
          </div>

          <button onClick={() => setStep(3)}
            className="w-full rounded-md bg-primary py-2.5 text-sm font-semibold text-primary-foreground">
            Continuar
          </button>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">Revisão</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Nome</dt><dd className="font-medium">{nome}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Capital</dt><dd className="tabular font-mono">${capital.toLocaleString("en-US")}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Modo</dt><dd>{MODOS_META.find((m) => m.key === modo)?.label}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Moedas</dt><dd className="tabular font-mono">{symbols.length}{hedgeMode ? " × 2 (hedge)" : ""}</dd></div>
              {(basePctOv != null || maxSoOv != null || tpPctOv != null) && (
                <div className="flex justify-between"><dt className="text-muted-foreground">Overrides</dt><dd className="tabular font-mono text-xs">
                  {basePctOv != null && `base ${basePctOv}% `}
                  {maxSoOv != null && `SO ${maxSoOv} `}
                  {tpPctOv != null && `TP ${tpPctOv}%`}
                </dd></div>
              )}
            </dl>
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">Hedge mode</h2>
                <p className="text-xs text-muted-foreground">Roda long + short simultâneos por moeda. Dobra os ciclos e o orçamento.</p>
              </div>
              <button onClick={() => setHedgeMode(!hedgeMode)}
                className={`h-6 w-11 rounded-full transition ${hedgeMode ? "bg-primary" : "bg-muted"}`}>
                <div className={`h-5 w-5 rounded-full bg-background transition ${hedgeMode ? "translate-x-5" : "translate-x-0.5"}`} />
              </button>
            </div>
            {hedgeMode && (
              <p className="mt-2 text-xs text-amber-300">
                ⚠️ Experimental (v2.1). Valide one-way por 2–4 semanas antes de ativar em capital significativo.
              </p>
            )}
          </div>

          <div className={`rounded-xl border p-5 ${excede ? "border-[color:var(--loss)] bg-[color:var(--loss)]/5" : "border-border bg-card"}`}>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">Orçamento de pior caso</div>
            <div className={`mt-1 tabular font-mono text-2xl font-bold ${excede ? "text-[color:var(--loss)]" : "text-foreground"}`}>
              ${piorCaso.toLocaleString("en-US", { maximumFractionDigits: 0 })}
            </div>
            {excede && (
              <p className="mt-2 text-xs text-[color:var(--loss)]">
                ⚠️ Excede o capital de ${capital.toLocaleString("en-US")}. Reduza moedas, desative hedge, ou escolha modo mais conservador.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">Risco & Guards</h2>
            <div className="mt-3 space-y-3 text-sm">
              <Slider label="Stop loss por moeda (%)" value={stopLossPct} onChange={setStopLossPct} min={3} max={15} />
              <Slider label="Cut loss (equity ≤ %)" value={cutLossPct} onChange={setCutLossPct} min={30} max={95} />
              <Slider label="Profit transfer (equity ≥ %)" value={profitPct} onChange={setProfitPct} min={105} max={200} />
              <Slider label="Perda máxima do dia (% capital)" value={perdaDiaPct} onChange={setPerdaDiaPct} min={2} max={30} />
            </div>
          </div>

          <button onClick={salvar} disabled={saving || symbols.length === 0}
            className="w-full rounded-md bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50">
            {saving ? "Criando..." : "Criar em DRY RUN"}
          </button>
        </div>
      )}
    </div>
  );
}

function Slider({ label, value, onChange, min, max }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number }) {
  return (
    <div>
      <div className="flex justify-between text-xs"><span className="text-muted-foreground">{label}</span><span className="tabular font-mono">{value}%</span></div>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-[color:var(--profit)]" />
    </div>
  );
}
