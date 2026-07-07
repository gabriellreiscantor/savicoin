import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { MODOS_META, COIN_SETS } from "@/lib/modos";
import { ChevronLeft } from "lucide-react";

export const Route = createFileRoute("/_authenticated/new")({
  ssr: false,
  component: NewPortfolioWizard,
});

type Modo = { modo: string; base_pct: number; max_so: number; desvio_pct: number; mult_desvio: number; mult_volume: number };

function calcPiorCaso(capital: number, modo: Modo, nCoins: number): number {
  let sum = capital * (modo.base_pct / 100);
  for (let i = 1; i <= modo.max_so; i++) {
    sum += capital * (modo.base_pct / 100) * Math.pow(modo.mult_volume, i);
  }
  return sum * nCoins;
}

function NewPortfolioWizard() {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [nome, setNome] = useState("");
  const [capital, setCapital] = useState<number>(1000);
  const [modo, setModo] = useState<string>("moderado");
  const [coinSet, setCoinSet] = useState<"majors" | "top5" | "custom">("majors");
  const [customCoins, setCustomCoins] = useState("BTCUSDT,ETHUSDT");
  const [cutLossPct, setCutLossPct] = useState(70);
  const [profitPct, setProfitPct] = useState(130);
  const [perdaDiaPct, setPerdaDiaPct] = useState(10);
  const [modosCache, setModosCache] = useState<Modo[] | null>(null);
  const [saving, setSaving] = useState(false);

  // fetch modos once
  if (!modosCache) {
    supabase.from("config_modos").select("*").then(({ data }) => setModosCache((data ?? []) as Modo[]));
  }

  const coins = coinSet === "custom"
    ? customCoins.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
    : COIN_SETS[coinSet];
  const modoObj = modosCache?.find((m) => m.modo === modo);
  const piorCaso = modoObj ? calcPiorCaso(capital, modoObj, coins.length) : 0;
  const excede = piorCaso > capital;

  async function salvar() {
    setSaving(true);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) throw new Error("Sem sessão");
      const { data: p, error } = await supabase.from("portfolios").insert({
        user_id: user.user.id,
        nome, capital_usd: capital, modo,
        equity_guard_cut_loss_usd: capital * (cutLossPct / 100),
        profit_guard_transfer_at_usd: capital * (profitPct / 100),
        perda_maxima_dia_usd: capital * (perdaDiaPct / 100),
      }).select().single();
      if (error) throw error;
      const rows = coins.map((symbol) => ({ portfolio_id: p.id, symbol }));
      const { error: e2 } = await supabase.from("moedas_estado").insert(rows);
      if (e2) throw e2;
      toast.success("Portfólio criado em DRY RUN");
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
          <h2 className="text-lg font-semibold">Nome & capital</h2>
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
          <button disabled={!nome || capital < 10} onClick={() => setStep(2)}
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
            <div className="mt-3 flex gap-2">
              {(["majors", "top5", "custom"] as const).map((k) => (
                <button key={k} onClick={() => setCoinSet(k)}
                  className={`flex-1 rounded-md border px-3 py-2 text-xs font-medium ${coinSet === k ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                  {k === "majors" ? "Majors" : k === "top5" ? "Top 5" : "Custom"}
                </button>
              ))}
            </div>
            {coinSet === "custom" ? (
              <textarea value={customCoins} onChange={(e) => setCustomCoins(e.target.value)}
                rows={3}
                className="mt-3 w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular font-mono outline-none focus:border-primary"
                placeholder="BTCUSDT,ETHUSDT,SOLUSDT" />
            ) : (
              <div className="mt-3 flex flex-wrap gap-1 text-xs">
                {coins.map((c) => (
                  <span key={c} className="rounded bg-muted px-2 py-0.5 font-mono">{c}</span>
                ))}
              </div>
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
              <div className="flex justify-between"><dt className="text-muted-foreground">Moedas</dt><dd className="tabular font-mono">{coins.length}</dd></div>
            </dl>
          </div>

          <div className={`rounded-xl border p-5 ${excede ? "border-[color:var(--loss)] bg-[color:var(--loss)]/5" : "border-border bg-card"}`}>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">Orçamento de pior caso</div>
            <div className={`mt-1 tabular font-mono text-2xl font-bold ${excede ? "text-[color:var(--loss)]" : "text-foreground"}`}>
              ${piorCaso.toLocaleString("en-US", { maximumFractionDigits: 0 })}
            </div>
            {excede && (
              <p className="mt-2 text-xs text-[color:var(--loss)]">
                ⚠️ Excede o capital de ${capital.toLocaleString("en-US")}. Reduza o número de moedas, o capital exposto, ou escolha modo mais conservador.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">Guards</h2>
            <div className="mt-3 space-y-3 text-sm">
              <Slider label="Cut loss (equity ≤ %)" value={cutLossPct} onChange={setCutLossPct} min={30} max={95} />
              <Slider label="Profit transfer (equity ≥ %)" value={profitPct} onChange={setProfitPct} min={105} max={200} />
              <Slider label="Perda máxima do dia (% capital)" value={perdaDiaPct} onChange={setPerdaDiaPct} min={2} max={30} />
            </div>
          </div>

          <button onClick={salvar} disabled={saving}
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
