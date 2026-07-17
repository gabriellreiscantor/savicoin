// Guia de Estratégias — página educativa. Público leigo. Dados reais:
// - ficha técnica vem de config_estrategias
// - capital mínimo por moeda calculado via montarGrade() + minOrderFor()
// - simulador reusa gerarSetup() do savisetup
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { montarGrade } from "../../../supabase/functions/_shared/grade";
import { gerarSetup, type PerfilRisco } from "@/lib/savisetup";
import { minOrderFor } from "@/lib/validators";
import { InfoTip } from "@/lib/glossary";
import { CheckCircle2, XCircle, AlertTriangle, Sparkles, Info } from "lucide-react";

export const Route = createFileRoute("/_authenticated/guia-estrategias")({
  ssr: false,
  component: GuiaEstrategiasPage,
});

type EstRow = {
  estrategia: string;
  label: string;
  camadas: number;
  mult_volume: number;
  mult_desvio: number;
  desvio_pct: number;
  tp_pct: number;
  lados: string;
};

// Curadoria por estratégia — resumo humano + selo de validação.
// Baseado no laboratório interno (backtest crashes históricos + WR observado).
const CURADORIA: Record<string, {
  headline: string;
  descricao: string;
  gauge: "oficial" | "aprovada" | "reprovada" | "insuficiente";
  selo: string;
  detalhe: string;
}> = {
  ai: {
    headline: "Equilibrada — a oficial da casa.",
    descricao: "Muitos ciclos pequenos, tanto na alta quanto na queda. É o padrão que a gente recomenda pra quem tá começando.",
    gauge: "oficial",
    selo: "WR ~81% no laboratório · APROVADA no backtest de crashes a 3x",
    detalhe: "Sobreviveu ao FTX, COVID e maio/21 com corte automático em ~30% no pior caso.",
  },
  bull_ai: {
    headline: "Só compra — pra mercado subindo.",
    descricao: "Igual à AI, mas ignora vendas a descoberto. Boa pra quem quer só surfar alta e dormir tranquilo.",
    gauge: "aprovada",
    selo: "WR estimado ~78% · APROVADA em mês lateral e cenário bull",
    detalhe: "Em bear prolongado fica parada — vantagem de menor risco, custo de menos oportunidades.",
  },
  millionaire: {
    headline: "Agressiva — ganha grande, exige banca grande.",
    descricao: "Camadas maiores e mais dobros. Cada moeda pede muito mais capital de reserva. Ciclos rendem mais quando fecham, mas o custo de manter é alto.",
    gauge: "reprovada",
    selo: "WR ~57% · REPROVADA a 3x · requer ~$1.6k/moeda",
    detalhe: "Não sobreviveu nem ao mês lateral no backtest a 3x — desbloqueie só com capital robusto e alavancagem baixa.",
  },
  multiplication: {
    headline: "Ultra-agressiva — experimento.",
    descricao: "Camadas ainda mais fundas e mais rápido. Grade fecha um pouco antes, mas o pior caso é mais duro.",
    gauge: "insuficiente",
    selo: "Dados insuficientes — em observação no laboratório",
    detalhe: "Ainda sem histórico estatístico validado — use só em testnet ou com fração pequena.",
  },
};

const CAPITAL_EXEMPLOS = [100, 500, 1000, 5000, 10000];
const LEVERAGES = [2, 3, 5, 10];
const RESERVA_PCT = 0.40; // regra 40/60 do SaviSetup

// Capital mínimo por moeda (uma moeda operando) para uma estratégia + leverage.
// Base = notional da grade cheia sobre o menor piso da HL ($10 em XRP/DOGE).
function capitalMinPorMoeda(est: EstRow, leverage: number): number {
  const piso = minOrderFor("XRPUSDT"); // cheap tier — o piso mais baixo da tabela
  const notional = montarGrade({ firstOrderUsd: piso, estrategia: est }).totalUsd;
  const margem = notional / leverage;
  return margem / RESERVA_PCT;
}

function moedasEmCapital(est: EstRow, leverage: number, capital: number): number {
  const cap = capitalMinPorMoeda(est, leverage);
  if (cap <= 0) return 0;
  return Math.floor(capital / cap);
}

function GuiaEstrategiasPage() {
  const [rows, setRows] = useState<EstRow[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    supabase.from("config_estrategias").select("*").then(({ data, error }) => {
      if (!alive) return;
      if (error) { setErro(error.message); return; }
      const norm: EstRow[] = (data ?? []).map((d: any) => ({
        estrategia: String(d.estrategia),
        label: String(d.label),
        camadas: Number(d.camadas),
        mult_volume: Number(d.mult_volume),
        mult_desvio: Number(d.mult_desvio),
        desvio_pct: Number(d.desvio_pct),
        tp_pct: Number(d.tp_pct),
        lados: String(d.lados),
      }));
      // ordem manual: ai, bull_ai, millionaire, multiplication (do mais recomendado ao mais experimental)
      const ordem = ["ai", "bull_ai", "millionaire", "multiplication"];
      norm.sort((a, b) => ordem.indexOf(a.estrategia) - ordem.indexOf(b.estrategia));
      setRows(norm);
    });
    return () => { alive = false; };
  }, []);

  return (
    <div className="space-y-8 pb-16">
      <header className="space-y-2">
        <h1 className="text-2xl font-display text-[color:var(--foreground)]">Guia de Estratégias</h1>
        <p className="text-sm text-[color:var(--fg-secondary)] leading-relaxed">
          Cada estratégia é um jeito diferente do robô comprar em camadas.
          Aqui a gente traduz cada uma em linguagem humana, mostra a régua de capital,
          e você simula quantas moedas dá pra rodar com o que tem no bolso.
        </p>
      </header>

      {erro && (
        <div className="rounded-lg border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/10 px-3 py-2 text-xs text-[color:var(--loss)]">
          erro carregando estratégias: {erro}
        </div>
      )}

      {!rows && !erro && (
        <div className="text-sm text-[color:var(--fg-secondary)]">carregando…</div>
      )}

      {rows && (
        <>
          <Simulador estrategias={rows} />

          <div className="space-y-6">
            {rows.map((est) => <EstrategiaCard key={est.estrategia} est={est} />)}
          </div>

          <FooterHonesto />
        </>
      )}
    </div>
  );
}

// ------ Card por estratégia ------
function EstrategiaCard({ est }: { est: EstRow }) {
  const cur = CURADORIA[est.estrategia] ?? {
    headline: est.label, descricao: "", gauge: "insuficiente" as const, selo: "", detalhe: "",
  };
  const gaugeStyle: Record<string, string> = {
    oficial:      "border-[color:var(--accent-gold)]/50 bg-[color:var(--accent-gold)]/10 text-[color:var(--accent-gold)]",
    aprovada:     "border-[color:var(--profit)]/50 bg-[color:var(--profit)]/10 text-[color:var(--profit)]",
    reprovada:    "border-[color:var(--loss)]/50 bg-[color:var(--loss)]/10 text-[color:var(--loss)]",
    insuficiente: "border-[color:var(--info)]/40 bg-[color:var(--info)]/10 text-[color:var(--info)]",
  };
  const gaugeIcon = {
    oficial: <Sparkles size={13} />,
    aprovada: <CheckCircle2 size={13} />,
    reprovada: <XCircle size={13} />,
    insuficiente: <AlertTriangle size={13} />,
  }[cur.gauge];

  return (
    <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--surface)] p-4 sm:p-5 space-y-4">
      {/* Header do card */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold text-[color:var(--foreground)]">{est.label}</h2>
          <code className="text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">{est.estrategia}</code>
          <span className={`ml-auto inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${gaugeStyle[cur.gauge]}`}>
            {gaugeIcon}
            {cur.gauge === "oficial" ? "OFICIAL" : cur.gauge === "aprovada" ? "APROVADA" : cur.gauge === "reprovada" ? "REPROVADA" : "EM OBSERVAÇÃO"}
          </span>
        </div>
        <p className="text-sm font-medium text-[color:var(--foreground)]">{cur.headline}</p>
        <p className="text-sm text-[color:var(--fg-secondary)] leading-relaxed">{cur.descricao}</p>
      </div>

      {/* Ficha técnica */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        <Ficha label="Camadas" value={String(est.camadas)}
          tip={`Base + safety orders. ${est.camadas} camadas = 1 ordem inicial + ${est.camadas - 1} reforços automáticos se o preço andar contra.`} />
        <Ficha label="Mult. volume" value={`×${est.mult_volume}`}
          tip="Quanto cada reforço fica maior que o anterior. Mult. 2 = cada camada dobra a anterior." />
        <Ficha label="Mult. desvio" value={`×${est.mult_desvio}`}
          tip="Quanto o gatilho da próxima camada se distancia. >1 = camadas mais espaçadas conforme a queda." />
        <Ficha label="Desvio base" value={`${est.desvio_pct}%`}
          tip="Distância % entre a 1ª ordem e o 1º reforço." />
        <Ficha label="TP" value={`${est.tp_pct}%`}
          tip="Lucro-alvo. Ciclo fecha quando o preço volta ao preço médio + TP." />
      </div>
      <div className="text-xs text-[color:var(--fg-secondary)]">
        Lados: <span className="text-[color:var(--foreground)]">{est.lados === "long" ? "só compra (long)" : "compra e venda (long + short)"}</span>
      </div>

      {/* Selo de validação */}
      <div className={`rounded-lg border p-3 text-xs space-y-1 ${gaugeStyle[cur.gauge]}`}>
        <div className="flex items-center gap-1.5 font-medium">{gaugeIcon} {cur.selo}</div>
        {cur.detalhe && <div className="text-[color:var(--fg-secondary)]">{cur.detalhe}</div>}
      </div>

      {/* Tabela de capital mínimo */}
      <TabelaCapital est={est} />
    </section>
  );
}

function Ficha({ label, value, tip }: { label: string; value: string; tip: string }) {
  return (
    <div className="rounded-md border border-[color:var(--border)] bg-[color:var(--background)]/40 px-2.5 py-2">
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">
        {label} <InfoTip text={tip} />
      </div>
      <div className="mt-0.5 text-sm font-semibold text-[color:var(--foreground)]">{value}</div>
    </div>
  );
}

function TabelaCapital({ est }: { est: EstRow }) {
  const linhas = useMemo(() => LEVERAGES.map((lev) => {
    const capMin = capitalMinPorMoeda(est, lev);
    return {
      lev,
      capMin,
      exemplos: CAPITAL_EXEMPLOS.map((c) => ({ capital: c, moedas: moedasEmCapital(est, lev, c) })),
    };
  }), [est]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 text-xs font-medium text-[color:var(--foreground)]">
        Capital mínimo por moeda
        <InfoTip text="Menor banca para rodar uma moeda com a grade cheia usando 40% do capital em margem. Base: piso de $10 (XRP/DOGE)." />
      </div>
      <div className="overflow-x-auto no-scrollbar -mx-4 sm:mx-0 px-4 sm:px-0">
        <table className="w-full min-w-[520px] text-xs">
          <thead>
            <tr className="text-left text-[color:var(--fg-secondary)]">
              <th className="pb-1.5 pr-3 font-medium">Leverage</th>
              <th className="pb-1.5 pr-3 font-medium">Mín / moeda</th>
              {CAPITAL_EXEMPLOS.map((c) => (
                <th key={c} className="pb-1.5 pr-3 font-medium text-right">${c.toLocaleString("en-US")}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[color:var(--border)]/60">
            {linhas.map((l) => (
              <tr key={l.lev}>
                <td className="py-1.5 pr-3 font-semibold text-[color:var(--foreground)]">{l.lev}×</td>
                <td className="py-1.5 pr-3 text-[color:var(--foreground)]">
                  ${l.capMin.toFixed(0)}
                </td>
                {l.exemplos.map((e) => (
                  <td key={e.capital} className={`py-1.5 pr-3 text-right ${e.moedas > 0 ? "text-[color:var(--foreground)]" : "text-[color:var(--fg-secondary)]/50"}`}>
                    {e.moedas > 0 ? `${e.moedas} moeda${e.moedas > 1 ? "s" : ""}` : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[10px] text-[color:var(--fg-secondary)]">
        "—" = capital insuficiente pra rodar nem uma moeda com essa combinação.
      </p>
    </div>
  );
}

// ------ Simulador ------
function Simulador({ estrategias }: { estrategias: EstRow[] }) {
  const [capital, setCapital] = useState<number>(500);
  const [perfil, setPerfil] = useState<PerfilRisco>("medio");
  const [leverage, setLeverage] = useState<number>(3);

  const setup = useMemo(() => {
    if (!capital || capital <= 0) return null;
    return gerarSetup({ capitalUsd: capital, motor: "perp", leverage, perfilRisco: perfil });
  }, [capital, perfil, leverage]);

  const estUsada = estrategias.find((e) => e.estrategia === setup?.estrategia);

  return (
    <section className="rounded-xl border border-[color:var(--accent-gold)]/30 bg-[color:var(--accent-gold)]/5 p-4 sm:p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles size={14} className="text-[color:var(--accent-gold)]" />
        <h2 className="text-sm font-semibold text-[color:var(--foreground)]">Simulador rápido</h2>
        <InfoTip text="Usa o mesmo SaviSetup do wizard — te diz na hora quantas moedas cabem com o seu capital, e qual estratégia é escolhida." />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">Capital (USD)</span>
          <input
            type="number" min={0} inputMode="decimal"
            value={capital}
            onChange={(e) => setCapital(Number(e.target.value) || 0)}
            className="w-full rounded-md border border-[color:var(--border)] bg-[color:var(--background)] px-2.5 py-1.5 text-sm text-[color:var(--foreground)]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">Perfil</span>
          <select
            value={perfil}
            onChange={(e) => setPerfil(e.target.value as PerfilRisco)}
            className="w-full rounded-md border border-[color:var(--border)] bg-[color:var(--background)] px-2.5 py-1.5 text-sm text-[color:var(--foreground)]"
          >
            <option value="seguro">Seguro (AI)</option>
            <option value="medio">Médio (Millionaire→AI)</option>
            <option value="ousado">Ousado (Millionaire)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">Leverage</span>
          <select
            value={leverage}
            onChange={(e) => setLeverage(Number(e.target.value))}
            className="w-full rounded-md border border-[color:var(--border)] bg-[color:var(--background)] px-2.5 py-1.5 text-sm text-[color:var(--foreground)]"
          >
            {[1, 2, 3, 5, 10].map((l) => <option key={l} value={l}>{l}×</option>)}
          </select>
        </label>
      </div>

      {/* Resultado */}
      {setup && (
        setup.valido ? (
          <div className="rounded-lg border border-[color:var(--profit)]/40 bg-[color:var(--profit)]/10 p-3 space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-[color:var(--profit)]">
              <CheckCircle2 size={13} /> Viável — estratégia {estUsada?.label ?? setup.estrategia}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[color:var(--foreground)]">
              <SimStat k="Moedas" v={String(setup.moedas.length)} />
              <SimStat k="1ª ordem (média)" v={`$${(setup.moedas.reduce((s, m) => s + m.firstOrderUsd, 0) / Math.max(1, setup.moedas.length)).toFixed(2)}`} />
              <SimStat k="Margem total" v={`$${setup.custoGradeTotal.toFixed(0)} (${setup.pctCapitalEmGrade}%)`} />
              <SimStat k="Leverage efetivo" v={`${setup.leverage}×`} />
            </div>
            <div className="text-[10px] text-[color:var(--fg-secondary)]">
              Guard dispara em ~{setup.distanciaEquityGuardPct}% de queda · liquidação só em ~{setup.distanciaLiquidacaoPct}%.
            </div>
            {setup.avisos.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[10px] text-[color:var(--fg-secondary)]">
                {setup.avisos.slice(0, 3).map((a, i) => <li key={i}>• {a}</li>)}
              </ul>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/10 p-3 text-xs text-[color:var(--loss)]">
            Inviável: {setup.motivoInvalido}
          </div>
        )
      )}
    </section>
  );
}

function SimStat({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-[color:var(--fg-secondary)]">{k}</div>
      <div className="font-semibold">{v}</div>
    </div>
  );
}

function FooterHonesto() {
  return (
    <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--background)]/40 p-4 text-xs text-[color:var(--fg-secondary)] leading-relaxed space-y-2">
      <div className="flex items-center gap-1.5 font-medium text-[color:var(--foreground)]">
        <Info size={13} /> Aviso honesto
      </div>
      <p>
        Nada aqui é garantia de lucro. Toda projeção é baseada em backtest histórico —
        mercado real pode ter cenários piores. Nosso pior caso testado foi de <span className="text-[color:var(--loss)] font-medium">-30%</span> de drawdown
        no crash da FTX (nov/22), com corte automático via equity guard em 70%.
      </p>
      <p>
        Veja o <a href="/backtest" className="text-[color:var(--accent-gold)] hover:underline">relatório completo de backtest</a> pra entender
        cada cenário testado (COVID, maio/21, FTX, iene/24 e mês lateral de controle).
      </p>
    </div>
  );
}
