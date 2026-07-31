// /estrategias — Guia + Otimizador em uma página só. Pré-mainnet.
// - Nenhuma matemática de grade local: montarGrade e gerarSetup são fonte única.
// - "Aplicar" nunca cria portfolio direto — carrega o wizard SaviSetup pré-preenchido
//   (backtest obrigatório + criação via RPC lá dentro).
// - Sem toggle de hedge (Hyperliquid = one-way): badge explicativo.
// - Ficha por estratégia vem de config_estrategias (dados reais do banco).

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isEstrategiaLab } from "@/lib/lab";

import {
  BookMarked, Info, Sparkles, ChevronDown, ChevronUp,
  CheckCircle2, XCircle, AlertTriangle, ArrowRight,
} from "lucide-react";
import {
  PLAYBOOKS, findPlaybookForCapital, perfilColor,
  PREFILL_KEY, type Playbook, type Prefill,
} from "@/lib/playbooks";
import {
  gerarSetup, type PerfilRisco, type SetupResult,
  SAVISETUP_ESTRATEGIAS,
} from "@/lib/savisetup";
import { montarGrade, type GradeStrategy } from "../../../supabase/functions/_shared/grade";
import { minOrderFor } from "@/lib/validators";
import { anatomiaLucro } from "@/lib/optimizer";
import { InfoTip } from "@/lib/glossary";

export const Route = createFileRoute("/_authenticated/estrategias")({
  ssr: false,
  component: EstrategiasPage,
});

// ---------- Curadoria (rótulo humano + selo de validação) ----------
type Gauge = "oficial" | "aprovada" | "reprovada" | "insuficiente";
const CURADORIA: Record<string, {
  headline: string; descricao: string; gauge: Gauge; selo: string; detalhe: string;
}> = {
  ai: {
    headline: "Equilibrada — a oficial da casa.",
    descricao: "Muitos ciclos pequenos. Padrão recomendado pra quem tá começando.",
    gauge: "oficial",
    selo: "WR ~81% no laboratório · APROVADA no backtest de crashes a 3x",
    detalhe: "Sobreviveu FTX, COVID e mai/21 com corte automático em ~30% no pior caso.",
  },
  bull_ai: {
    headline: "Só compra — pra mercado subindo.",
    descricao: "Igual à AI, mas ignora short. Boa pra surfar alta e dormir tranquilo.",
    gauge: "aprovada",
    selo: "WR estimado ~78% · APROVADA em bull e lateral",
    detalhe: "Em bear prolongado fica parada — menor risco em troca de menos oportunidades.",
  },
  millionaire: {
    headline: "Agressiva — ganha grande, exige banca grande.",
    descricao: "Camadas dobrando (2×). Cada moeda pede muito capital de reserva.",
    gauge: "reprovada",
    selo: "WR ~57% · REPROVADA a 3x · requer ~$1.6k/moeda",
    detalhe: "Não sobreviveu nem ao mês lateral no backtest a 3x. Só com capital robusto e leverage baixo.",
  },
  multiplication: {
    headline: "Ultra-agressiva — experimento.",
    descricao: "Camadas ainda mais fundas e mais rápido. Fecha antes, mas o pior caso é mais duro.",
    gauge: "insuficiente",
    selo: "Dados insuficientes — em observação",
    detalhe: "Sem histórico estatístico validado. Use só em testnet ou com fração pequena.",
  },
};

type EstRow = GradeStrategy & {
  estrategia: string; label: string; camadas: number;
  mult_volume: number; mult_desvio: number; desvio_pct: number;
  tp_pct: number; lados: string;
};

const CAPITAL_EXEMPLOS = [200, 500, 1000, 2500, 5000];
const LEVERAGES = [2, 3, 5, 10];
const RESERVA_PCT = 0.40;

function capitalMinPorMoeda(est: EstRow, leverage: number): number {
  const piso = minOrderFor("XRPUSDT");
  const notional = montarGrade({ firstOrderUsd: piso, estrategia: est }).totalUsd;
  return (notional / leverage) / RESERVA_PCT;
}
function moedasEmCapital(est: EstRow, leverage: number, capital: number): number {
  const cap = capitalMinPorMoeda(est, leverage);
  return cap > 0 ? Math.floor(capital / cap) : 0;
}

// ============================ PÁGINA ============================
function EstrategiasPage() {
  const navigate = useNavigate();

  const [capital, setCapital] = useState<number>(500);
  const [perfil, setPerfil] = useState<PerfilRisco>("medio");
  const [usdBrl, setUsdBrl] = useState<number>(5.4);

  const [rows, setRows] = useState<EstRow[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const [openKey, setOpenKey] = useState<string | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    let alive = true;
    supabase.from("config_estrategias").select("*").then(({ data, error }) => {
      if (!alive) return;
      if (error) { setErro(error.message); return; }
      const norm: EstRow[] = (data ?? [])
        // Variantes `_lab` são exclusivas do sandbox — o guia sério não as mostra.
        .filter((d: any) => !isEstrategiaLab(String(d.estrategia)))
        .map((d: any) => ({
          estrategia: String(d.estrategia), label: String(d.label),
          camadas: Number(d.camadas),
          mult_volume: Number(d.mult_volume), mult_desvio: Number(d.mult_desvio),
          desvio_pct: Number(d.desvio_pct), tp_pct: Number(d.tp_pct),
          lados: String(d.lados),
        }));
      const ordem = ["ai", "bull_ai", "millionaire", "multiplication"];
      norm.sort((a, b) => ordem.indexOf(a.estrategia) - ordem.indexOf(b.estrategia));
      setRows(norm);

    });
    return () => { alive = false; };
  }, []);

  const matchKey = useMemo(() => findPlaybookForCapital(capital)?.key ?? null, [capital]);
  useEffect(() => {
    if (!matchKey) return;
    setOpenKey(matchKey);
    const el = cardRefs.current[matchKey];
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [matchKey]);

  function irParaWizard(cap: number, pf: PerfilRisco, origem: string) {
    const prefill: Prefill = { capital: cap, perfil: pf, origem };
    try { sessionStorage.setItem(PREFILL_KEY, JSON.stringify(prefill)); } catch {}
    navigate({ to: "/new" });
  }

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <header className="space-y-2">
        <div className="flex items-center gap-2">
          <BookMarked size={16} className="text-[color:var(--accent-gold)]" />
          <h1 className="caps text-[13px]">estratégias · guia</h1>
        </div>
        <p className="text-xs text-[color:var(--fg-secondary)] leading-relaxed">
          Cada estratégia é um jeito diferente do robô comprar em camadas.
          Aqui a gente traduz cada uma, mostra a régua de capital, e você lança o wizard
          com um clique — o SaviSetup dimensiona, o backtest valida, o portfólio nasce em dry run.
        </p>
      </header>

      {/* Simulador launcher */}
      <SimuladorLauncher
        capital={capital} setCapital={setCapital}
        perfil={perfil} setPerfil={setPerfil}
        usdBrl={usdBrl} setUsdBrl={setUsdBrl}
        onAplicar={() => irParaWizard(capital, perfil, "otimizador")}
        matchKey={matchKey}
      />

      {/* Playbooks */}
      <section className="space-y-3">
        <div className="caps text-[11px] text-[color:var(--fg-secondary)]">
          playbooks por faixa de capital
        </div>
        {PLAYBOOKS.map((pb) => (
          <PlaybookCard
            key={pb.key} pb={pb}
            isMatch={matchKey === pb.key}
            dim={!!matchKey && matchKey !== pb.key}
            open={openKey === pb.key}
            onToggle={() => setOpenKey(openKey === pb.key ? null : pb.key)}
            registerRef={(el) => { cardRefs.current[pb.key] = el; }}
            onAplicar={() => irParaWizard(pb.capital_default, pb.perfil, `playbook:${pb.key}`)}
          />
        ))}
      </section>

      {/* Ficha por estratégia */}
      {erro && (
        <div className="rounded-lg border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/10 px-3 py-2 text-xs text-[color:var(--loss)]">
          erro carregando estratégias: {erro}
        </div>
      )}
      {!rows && !erro && (
        <div className="text-sm text-[color:var(--fg-secondary)]">carregando ficha técnica…</div>
      )}
      {rows && (
        <section className="space-y-3">
          <div className="caps text-[11px] text-[color:var(--fg-secondary)]">
            estratégias — ficha técnica
          </div>
          {rows.map((est) => (
            <EstrategiaCard key={est.estrategia} est={est} capital={capital} />
          ))}
        </section>
      )}

      {/* Monte Carlo (transparência) */}
      <MonteCarloSection />

      {/* Footer honesto */}
      <FooterHonesto />
    </div>
  );
}

// ============================ Simulador Launcher ============================
function SimuladorLauncher(props: {
  capital: number; setCapital: (n: number) => void;
  perfil: PerfilRisco; setPerfil: (p: PerfilRisco) => void;
  usdBrl: number; setUsdBrl: (n: number) => void;
  onAplicar: () => void;
  matchKey: string | null;
}) {
  const { capital, setCapital, perfil, setPerfil, usdBrl, setUsdBrl, onAplicar, matchKey } = props;

  const preview = useMemo<SetupResult | null>(() => {
    if (!capital || capital <= 0) return null;
    return gerarSetup({ capitalUsd: capital, motor: "perp", perfilRisco: perfil });
  }, [capital, perfil]);

  const badge = preview && preview.valido
    ? { label: "viável", color: "var(--profit)" }
    : { label: "revise", color: "var(--loss)" };

  return (
    <div className="rounded-[14px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--card)] p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles size={14} className="text-[color:var(--accent-gold)]" />
        <span className="caps text-[11px]">otimizador · lançador do SaviSetup</span>
      </div>

      {/* Inputs */}
      <div className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-1">
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">sua banca (USD)</span>
          <div className="flex items-center rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 focus-within:border-[color:var(--accent-gold)]">
            <span className="mono text-[13px] text-[color:var(--fg-muted)]">$</span>
            <input
              type="number" min={0} inputMode="decimal"
              value={capital === 0 ? "" : capital}
              onChange={(e) => setCapital(Number(e.target.value) || 0)}
              className="mono w-full bg-transparent px-2 py-2.5 text-sm outline-none"
            />
          </div>
          <span className="text-[10px] text-[color:var(--fg-muted)]">
            ≈ R${(capital * usdBrl).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}
            <span className="ml-2">
              cotação
              <input type="number" step="0.01" value={usdBrl}
                onChange={(e) => setUsdBrl(Number(e.target.value) || 0)}
                className="mono ml-1 w-14 rounded-sm border border-[color:var(--border)] bg-[color:var(--background)] px-1 py-0.5 text-right text-[10px] outline-none focus:border-[color:var(--accent-gold)]" />
            </span>
          </span>
        </label>

        <label className="grid gap-1">
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">perfil de risco</span>
          <select value={perfil} onChange={(e) => setPerfil(e.target.value as PerfilRisco)}
            className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 text-sm outline-none">
            <option value="seguro">Seguro (AI · lev 2x)</option>
            <option value="medio">Médio (AI · lev 3x) — recomendado</option>
            <option value="ousado">Ousado (Millionaire liberado · lev 5x)</option>
          </select>
        </label>

        <div className="grid gap-1">
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">exchange</span>
          <div className="flex items-center justify-between rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 text-sm">
            <span className="text-[color:var(--fg-secondary)]">Hyperliquid</span>
            <span className="rounded-sm border border-[color:var(--info)]/40 px-1.5 py-0.5 caps text-[9px] text-[color:var(--info)]">
              one-way
            </span>
          </div>
          <span className="text-[10px] text-[color:var(--fg-muted)]">
            <InfoTip text="Hyperliquid opera em modo netted: long e short simultâneos no mesmo ativo são impossíveis. O filtro de tendência do robô decide o lado a cada ciclo." /> Sem hedge nativo.
          </span>
        </div>
      </div>

      {/* Preview */}
      {preview && (
        <div className="grid gap-3 md:grid-cols-3 border-t border-[color:var(--hairline)] pt-4">
          <BigStat
            label={<>moedas <InfoTip text="Definidas pelo gerarSetup do SaviSetup a partir do seu capital e perfil, respeitando o catálogo de liquidez e a regra 40/60." /></>}
            value={preview.valido ? String(preview.moedas.length) : "—"}
            hint={preview.valido ? preview.moedas.map((m) => m.symbol.replace("USDT", "")).join(" · ") : "aumente a banca"}
          />
          <BigStat
            label={<>margem em uso</>}
            value={preview.valido ? `${preview.pctCapitalEmGrade.toFixed(0)}%` : "—"}
            hint={preview.valido ? `$${preview.custoGradeTotal.toFixed(0)} de $${capital.toLocaleString("en-US")}` : "—"}
          >
            <div className="mt-2 h-1.5 rounded-full bg-[color:var(--surface-muted)] overflow-hidden">
              <div className="h-full rounded-full" style={{
                width: `${Math.min(100, preview.pctCapitalEmGrade)}%`,
                background: preview.pctCapitalEmGrade > 40 ? "var(--loss)" : "var(--accent-gold)",
              }} />
            </div>
            <p className="mt-1 text-[10px] text-[color:var(--fg-muted)]">reserva alvo: 60% livre</p>
          </BigStat>
          <BigStat
            label={<>estratégia · leverage</>}
            value={preview.valido ? `${preview.estrategia} · ${preview.leverage}×` : "—"}
            hint={preview.valido ? `disjuntor: guard ~${preview.distanciaEquityGuardPct}% · liq ~${preview.distanciaLiquidacaoPct}%` : preview.motivoInvalido}
          />
        </div>
      )}

      <div className="flex items-start gap-2 text-[11px]">
        <span className="rounded-sm border px-2 py-0.5 caps text-[10px]" style={{ borderColor: badge.color, color: badge.color }}>
          {badge.label}
        </span>
        <span className="text-[color:var(--fg-secondary)]">
          {preview?.valido
            ? "Prévia do SaviSetup — clique abaixo pra abrir no wizard, rodar o backtest e confirmar."
            : "Ajuste banca/perfil para caber na regra 40/60 do SaviSetup."}
        </span>
      </div>

      <button
        disabled={!preview?.valido}
        onClick={onAplicar}
        className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px disabled:opacity-50 disabled:hover:translate-y-0 flex items-center justify-center gap-2"
      >
        abrir no wizard SaviSetup <ArrowRight size={14} />
      </button>
      <p className="text-[10px] text-[color:var(--fg-muted)] text-center">
        O wizard exige backtest antes de criar. Portfólio nasce sempre em <span className="caps">dry run</span>.
      </p>

      {matchKey && (
        <p className="text-[10px] text-[color:var(--fg-muted)] text-center border-t border-[color:var(--hairline)] pt-3">
          Existe um playbook curado pra essa faixa: <span className="text-[color:var(--accent-gold)]">{matchKey}</span> abaixo.
        </p>
      )}
    </div>
  );
}

// ============================ Playbook Card ============================
function PlaybookCard(props: {
  pb: Playbook; isMatch: boolean; dim: boolean; open: boolean;
  onToggle: () => void; registerRef: (el: HTMLDivElement | null) => void;
  onAplicar: () => void;
}) {
  const { pb, isMatch, dim, open, onToggle, registerRef, onAplicar } = props;
  return (
    <div
      ref={registerRef}
      className="rounded-[14px] border transition"
      style={{
        borderColor: isMatch ? "var(--accent-gold)" : "var(--border)",
        background: "var(--card)",
        opacity: dim ? 0.6 : 1,
        boxShadow: isMatch ? "0 0 0 1px var(--accent-gold) inset" : undefined,
      }}
    >
      <button onClick={onToggle} className="flex w-full items-center gap-3 px-5 py-4 text-left">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono text-[11px] text-[color:var(--fg-muted)]">{pb.key}</span>
            <span className="caps text-[12px]">{pb.nome}</span>
            <span className="rounded-sm border px-1.5 py-0.5 caps text-[9px]"
              style={{ borderColor: perfilColor(pb.perfil_tone), color: perfilColor(pb.perfil_tone) }}>
              {pb.perfil}
            </span>
          </div>
          <div className="mt-1.5 mono text-[11px] text-[color:var(--fg-secondary)]">{pb.faixa_label}</div>
          <div className="mt-1 text-[11px] text-[color:var(--fg-secondary)]">{pb.destaque}</div>
        </div>
        {open ? <ChevronUp size={16} className="text-[color:var(--fg-muted)]" />
              : <ChevronDown size={16} className="text-[color:var(--fg-muted)]" />}
      </button>

      {open && (
        <div className="border-t border-[color:var(--hairline)] px-5 py-4 space-y-3">
          <p className="text-[12px] text-[color:var(--fg-secondary)] leading-relaxed">{pb.racional}</p>
          <div className="rounded-[8px] border border-[color:var(--hairline)] bg-[color:var(--background)] px-3 py-2 text-[11px] text-[color:var(--fg-secondary)]">
            capital sugerido: <span className="mono text-[color:var(--foreground)]">${pb.capital_default.toLocaleString("en-US")}</span>
            {" · "}perfil: <span className="text-[color:var(--foreground)]">{pb.perfil}</span>
          </div>
          <button
            onClick={onAplicar}
            className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px flex items-center justify-center gap-2"
          >
            usar este playbook no wizard <ArrowRight size={14} />
          </button>
          <p className="text-center text-[10px] text-[color:var(--fg-muted)]">
            dimensionado pelo SaviSetup · backtest obrigatório · dry run
          </p>
        </div>
      )}
    </div>
  );
}

// ============================ Estratégia Card ============================
function EstrategiaCard({ est, capital }: { est: EstRow; capital: number }) {
  const cur = CURADORIA[est.estrategia] ?? {
    headline: est.label, descricao: "", gauge: "insuficiente" as Gauge, selo: "", detalhe: "",
  };
  const gaugeStyle: Record<Gauge, string> = {
    oficial:      "border-[color:var(--accent-gold)]/50 bg-[color:var(--accent-gold)]/10 text-[color:var(--accent-gold)]",
    aprovada:     "border-[color:var(--profit)]/50 bg-[color:var(--profit)]/10 text-[color:var(--profit)]",
    reprovada:    "border-[color:var(--loss)]/50 bg-[color:var(--loss)]/10 text-[color:var(--loss)]",
    insuficiente: "border-[color:var(--info)]/40 bg-[color:var(--info)]/10 text-[color:var(--info)]",
  };
  const gaugeIcon = {
    oficial:      <Sparkles size={13} />,
    aprovada:     <CheckCircle2 size={13} />,
    reprovada:    <XCircle size={13} />,
    insuficiente: <AlertTriangle size={13} />,
  }[cur.gauge];
  const gaugeLabel = {
    oficial: "OFICIAL", aprovada: "APROVADA", reprovada: "REPROVADA", insuficiente: "EM OBSERVAÇÃO",
  }[cur.gauge];

  const [anatOpen, setAnatOpen] = useState(false);

  return (
    <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4 sm:p-5 space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-display text-[color:var(--foreground)]">{est.label}</h2>
          <code className="text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">{est.estrategia}</code>
          <span className={`ml-auto inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${gaugeStyle[cur.gauge]}`}>
            {gaugeIcon}{gaugeLabel}
          </span>
        </div>
        <p className="text-sm font-medium text-[color:var(--foreground)]">{cur.headline}</p>
        <p className="text-sm text-[color:var(--fg-secondary)] leading-relaxed">{cur.descricao}</p>
      </div>

      {/* Ficha técnica */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        <Ficha label="Camadas" value={String(est.camadas)}
          tip={`Base + safety orders. ${est.camadas} = 1 ordem inicial + ${est.camadas - 1} reforços se o preço andar contra.`} />
        <Ficha label="Mult. volume" value={`×${est.mult_volume}`}
          tip="Quanto cada reforço fica maior que o anterior. ×2 = cada camada dobra a anterior." />
        <Ficha label="Mult. desvio" value={`×${est.mult_desvio}`}
          tip="Espaçamento crescente entre camadas conforme a queda avança." />
        <Ficha label="Desvio base" value={`${est.desvio_pct}%`}
          tip="Distância % entre a 1ª ordem e o 1º reforço." />
        <Ficha label="TP" value={`${est.tp_pct}%`}
          tip="Lucro-alvo. Ciclo fecha em preço médio + TP." />
      </div>
      <div className="text-xs text-[color:var(--fg-secondary)]">
        Lados: <span className="text-[color:var(--foreground)]">{est.lados === "long" ? "só compra (long)" : "compra e venda (long + short)"}</span>
      </div>

      {/* Selo de validação */}
      <div className={`rounded-lg border p-3 text-xs space-y-1 ${gaugeStyle[cur.gauge]}`}>
        <div className="flex items-center gap-1.5 font-medium">{gaugeIcon} {cur.selo}</div>
        {cur.detalhe && <div className="text-[color:var(--fg-secondary)]">{cur.detalhe}</div>}
      </div>

      {/* Capital mínimo por moeda */}
      <TabelaCapital est={est} />

      {/* Anatomia do lucro */}
      <AnatomiaBox
        open={anatOpen}
        onToggle={() => setAnatOpen(!anatOpen)}
        est={est}
        capital={capital}
      />
    </section>
  );
}

function Ficha({ label, value, tip }: { label: string; value: string; tip: string }) {
  return (
    <div className="rounded-md border border-[color:var(--hairline)] bg-[color:var(--background)]/40 px-2.5 py-2">
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">
        {label} <InfoTip text={tip} />
      </div>
      <div className="mt-0.5 text-sm font-semibold text-[color:var(--foreground)]">{value}</div>
    </div>
  );
}

function TabelaCapital({ est }: { est: EstRow }) {
  const linhas = useMemo(() => LEVERAGES.map((lev) => ({
    lev,
    capMin: capitalMinPorMoeda(est, lev),
    exemplos: CAPITAL_EXEMPLOS.map((c) => ({ capital: c, moedas: moedasEmCapital(est, lev, c) })),
  })), [est]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 text-xs font-medium text-[color:var(--foreground)]">
        Capital mínimo por moeda
        <InfoTip text="Menor banca para rodar UMA moeda com grade cheia usando 40% do capital em margem. Base: piso HL de $10 (XRP/DOGE). Calculado ao vivo via montarGrade." />
      </div>
      <div className="overflow-x-auto -mx-4 sm:mx-0 px-4 sm:px-0">
        <table className="w-full min-w-[520px] text-xs">
          <thead>
            <tr className="text-left text-[color:var(--fg-secondary)] border-b border-[color:var(--hairline)]">
              <th className="pb-1.5 pr-3 font-medium">Leverage</th>
              <th className="pb-1.5 pr-3 font-medium">Mín / moeda</th>
              {CAPITAL_EXEMPLOS.map((c) => (
                <th key={c} className="pb-1.5 pr-3 font-medium text-right">${c.toLocaleString("en-US")}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[color:var(--hairline)]">
            {linhas.map((l) => (
              <tr key={l.lev}>
                <td className="py-1.5 pr-3 font-semibold text-[color:var(--foreground)]">{l.lev}×</td>
                <td className="py-1.5 pr-3 text-[color:var(--foreground)] mono">${l.capMin.toFixed(0)}</td>
                {l.exemplos.map((e) => (
                  <td key={e.capital} className={`py-1.5 pr-3 text-right mono ${e.moedas > 0 ? "text-[color:var(--foreground)]" : "text-[color:var(--fg-muted)]"}`}>
                    {e.moedas > 0 ? `${e.moedas}` : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[10px] text-[color:var(--fg-muted)]">
        "—" = capital insuficiente pra rodar nem 1 moeda com essa combinação.
      </p>
    </div>
  );
}

function AnatomiaBox({ open, onToggle, est, capital }: {
  open: boolean; onToggle: () => void; est: EstRow; capital: number;
}) {
  const a = useMemo(() => {
    const foAlvo = Math.max(minOrderFor("XRPUSDT"), (capital * 0.08) / Math.max(1, 3));
    return anatomiaLucro(foAlvo, est, 1, capital || 500, false);
  }, [est, capital]);

  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--background)]">
      <button onClick={onToggle} className="flex w-full items-center justify-between px-3 py-2 text-left">
        <div className="flex items-center gap-2 text-[11px]">
          <Info size={12} className="text-[color:var(--fg-muted)]" />
          <span className="caps text-[10px]">anatomia do lucro (1 moeda)</span>
          <span className="text-[color:var(--fg-muted)]">estimativas, não previsão</span>
        </div>
        {open ? <ChevronUp size={14} className="text-[color:var(--fg-muted)]" /> : <ChevronDown size={14} className="text-[color:var(--fg-muted)]" />}
      </button>
      {open && (
        <div className="border-t border-[color:var(--hairline)] px-3 py-3 space-y-3 text-[11px]">
          <table className="w-full">
            <thead>
              <tr className="text-[color:var(--fg-muted)]">
                <th className="text-left caps text-[9px] py-1">final</th>
                <th className="text-right caps text-[9px] py-1">freq. estimada</th>
                <th className="text-right caps text-[9px] py-1">com sua config</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-[color:var(--hairline)]">
                <td className="py-1">TP direto</td>
                <td className="py-1 text-right mono text-[color:var(--fg-muted)]">~70%</td>
                <td className="py-1 text-right mono text-[color:var(--profit)]">+${a.tp_direto_usd.toFixed(2)}</td>
              </tr>
              <tr className="border-t border-[color:var(--hairline)]">
                <td className="py-1">TP após camadas</td>
                <td className="py-1 text-right mono text-[color:var(--fg-muted)]">~28%</td>
                <td className="py-1 text-right mono text-[color:var(--profit)]">+${a.tp_camadas_min.toFixed(2)}…${a.tp_camadas_max.toFixed(2)}</td>
              </tr>
              <tr className="border-t border-[color:var(--hairline)]">
                <td className="py-1">Stop</td>
                <td className="py-1 text-right mono text-[color:var(--fg-muted)]">~2%</td>
                <td className="py-1 text-right mono text-[color:var(--loss)]">−${a.stop_usd.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>
          <div className="rounded-[8px] border border-[color:var(--hairline)] bg-[color:var(--card)] p-3 leading-relaxed">
            <span className="mono">~{a.ciclos_mes.toFixed(0)}</span> ciclos/mês →
            <span className="mono text-[color:var(--profit)]"> {a.n_win.toFixed(0)} </span>
            lucro (<span className="mono">+${a.lucro_bruto.toFixed(0)}</span>) −
            <span className="mono text-[color:var(--loss)]"> {a.n_stop.toFixed(0)} </span>
            stops (<span className="mono">−${a.perda_bruta.toFixed(0)}</span>) −
            taxas HL (<span className="mono">−${a.taxas.toFixed(0)}</span>) =
            <span className="mono text-[color:var(--accent-gold)]"> ~+${a.resultado.toFixed(0)}/mês</span>
            <span className="text-[color:var(--fg-muted)]"> ({a.resultado_pct_banca.toFixed(1)}% da banca)</span>
          </div>
          <p className="text-[10px] text-[color:var(--fg-muted)]">
            Frequências (70/28/2) e ~60 ciclos/moeda/mês são estimativas de oscilação normal.
            Taxas usam 0.045% ida+volta (taker+maker HL). Meses de tendência forte ou crash fogem dessa conta — pra isso existem os guards.
          </p>
        </div>
      )}
    </div>
  );
}

// ============================ Monte Carlo (estático) ============================
function MonteCarloSection() {
  const linhas: [string, string, number, string][] = [
    ["alta",     "CoinTech2u 10x",  -190, "99%"],
    ["alta",     "Savini V2",         -3, "0%"],
    ["alta",     "Savini V3 EDGE",    +1, "0%"],
    ["lateral",  "CoinTech2u 10x",  -190, "100%"],
    ["lateral",  "Savini V2",        -17, "2%"],
    ["lateral",  "Savini V3 EDGE",   -10, "0%"],
    ["queda",    "CoinTech2u 10x",  -190, "100%"],
    ["queda",    "Savini V2",        -34, "15%"],
    ["queda",    "Savini V3 EDGE",   -18, "0%"],
    ["crashes",  "CoinTech2u 10x",  -190, "100%"],
    ["crashes",  "Savini V2",        -31, "9%"],
    ["crashes",  "Savini V3 EDGE",   -17, "0%"],
  ];
  return (
    <section className="rounded-[14px] border border-[color:var(--accent-gold)]/30 bg-[color:var(--card)] p-5 space-y-3">
      <div>
        <div className="caps text-[12px] text-[color:var(--accent-gold)]">transparência da simulação</div>
        <p className="mt-1 text-[11px] text-[color:var(--fg-secondary)]">
          Monte Carlo interno · 400 cenários × 4 regimes × 1 ano · banca inicial $200/moeda ·
          preço sintético sem reversão à média (pior caso pra grids).
          <span className="ml-1 text-[color:var(--fg-muted)]">Metodologia: normalização por vol horária BTC + alt-beta 1.5. Referência: relatório de crashes (Portão 4).</span>
        </p>
      </div>
      <div className="overflow-x-auto rounded-[8px] border border-[color:var(--hairline)]">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="border-b border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40">
              <th className="text-left caps text-[9px] text-[color:var(--fg-muted)] px-2.5 py-2">regime</th>
              <th className="text-left caps text-[9px] text-[color:var(--fg-muted)] px-2.5 py-2">variante</th>
              <th className="text-right caps text-[9px] text-[color:var(--fg-muted)] px-2.5 py-2">mediana / $200</th>
              <th className="text-right caps text-[9px] text-[color:var(--fg-muted)] px-2.5 py-2">ruína (1 ano)</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map(([regime, variante, med, ruina], i) => {
              const edge = variante.includes("V3");
              const tone = med >= 0 ? "text-[color:var(--profit)]" : med >= -20 ? "text-[color:var(--foreground)]" : "text-[color:var(--loss)]";
              const ruinaTone = ruina === "0%" ? "text-[color:var(--profit)]" : (ruina === "99%" || ruina === "100%") ? "text-[color:var(--loss)]" : "text-[color:var(--foreground)]";
              return (
                <tr key={i} className={`border-b border-[color:var(--hairline)] last:border-0 ${edge ? "bg-[color:var(--accent-gold)]/5" : ""}`}>
                  <td className="px-2.5 py-2 caps text-[10px] text-[color:var(--fg-secondary)]">{regime}</td>
                  <td className="px-2.5 py-2">{variante}</td>
                  <td className={`px-2.5 py-2 text-right mono ${tone}`}>{med >= 0 ? "+" : ""}${med}</td>
                  <td className={`px-2.5 py-2 text-right mono ${ruinaTone}`}>{ruina}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ============================ Footer ============================
function FooterHonesto() {
  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--card)]/40 p-4 space-y-2 text-[11px] text-[color:var(--fg-muted)] leading-relaxed">
      <div className="flex items-center gap-1.5 font-medium text-[color:var(--foreground)]">
        <Info size={13} /> Aviso honesto
      </div>
      <p>
        Nenhum playbook garante lucro. Toda projeção sai de backtest histórico + Monte Carlo — mercado real pode ter cenários piores.
      </p>
      <p>
        Pior caso histórico testado: <span className="text-[color:var(--loss)] font-medium">-30% de drawdown</span> no crash da FTX (nov/22),
        com corte automático via equity guard em 70%.{" "}
        <a href="/backtest" className="text-[color:var(--accent-gold)] hover:underline">Relatório completo de backtest →</a>
      </p>
      <p>Todo portfólio nasce em <span className="caps">dry run</span> — nenhum trade real até você ativar.</p>
    </div>
  );
}

// ---------- shared UI ----------
function BigStat({ label, value, hint, children }: { label: React.ReactNode; value: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--background)] p-3">
      <div className="caps text-[9px] text-[color:var(--fg-secondary)] flex items-center gap-1">{label}</div>
      <div className="mono mt-1 text-[20px] font-medium leading-none text-[color:var(--foreground)]">{value}</div>
      {hint && <div className="mt-1 text-[10px] text-[color:var(--fg-muted)]">{hint}</div>}
      {children}
    </div>
  );
}
