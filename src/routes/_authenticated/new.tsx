import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { MODOS_META, riskColor } from "@/lib/modos";
import { RiskDots } from "@/lib/ui";
import { InfoTip, Helper } from "@/lib/glossary";
import { TP_FLOOR_PCT, MIN_ORDER_USDT as SHARED_MIN, minOrderFor, tpBelowFloor } from "@/lib/validators";
import { piorCasoMargemPortfolio, type Estrategia, type MoedaConfig } from "@/lib/estrategias";
import { ChevronLeft, Check, X, AlertTriangle } from "lucide-react";
import { SaviSetupCard } from "@/components/SaviSetupCard";
import { isEstrategiaLab } from "@/lib/lab";

import type { SetupResult } from "@/lib/savisetup";
import { PREFILL_KEY, type Prefill } from "@/lib/playbooks";
import { useHlUniverse, toHl } from "@/lib/hlUniverse";
import { HlBadge } from "@/components/HlBadge";


export const Route = createFileRoute("/_authenticated/new")({
  ssr: false,
  component: NewPortfolioWizard,
});

type Modo = { modo: string; base_pct: number; max_so: number; desvio_pct: number; mult_desvio: number; mult_volume: number; tp_pct: number; permitir_short?: boolean; apenas_short?: boolean };
type CoinSet = { key: string; label: string; symbols: string[]; descricao: string | null };
type Preset = {
  key: string; label: string; descricao: string | null;
  capital_usd: number; modo: string; coin_set_key: string;
  base_pct_override: number | null; max_so_override: number | null; tp_pct_override: number | null;
  stop_loss_pct: number; equity_guard_pct: number; profit_guard_pct: number; perda_maxima_dia_pct: number;
  hedge_mode: boolean; ordem_ui: number;
};

type CoinSetMeta = { desc: string; perfil: string; minCapital: number };
const COIN_SET_META: Record<string, CoinSetMeta> = {
  majors:          { desc: "BTC e ETH — as duas maiores do mercado. Menos oscilação, ciclos mais lentos e seguros.", perfil: "conservador", minCapital: 400 },
  top5:            { desc: "As 5 maiores por valor de mercado (BTC, ETH, SOL, BNB, XRP). Equilíbrio entre estabilidade e frequência de ciclos.", perfil: "moderado", minCapital: 500 },
  cointech_core:   { desc: "As 5 moedas mais usadas pela comunidade CoinTech2u (DOGE, XRP, ADA, LINK, AVAX). Baratas e líquidas — grades cabem em capital menor.", perfil: "moderado", minCapital: 500 },
  cointech_l1:     { desc: "Blockchains Layer 1 da lista CoinTech2u (SOL, DOT, ATOM, NEAR, AVAX). Mais voláteis — mais ciclos e mais risco.", perfil: "moderado-agressivo", minCapital: 800 },
  cointech_defi:   { desc: "Tokens DeFi da lista CoinTech2u (LINK, UNI, AAVE, CRV). Volatilidade alta, boas para hedge mode.", perfil: "agressivo", minCapital: 800 },
  cointech_full10: { desc: "As 10 principais da tabela CoinTech2u rodando juntas. Máxima diversificação, exige mais capital.", perfil: "moderado", minCapital: 1500 },
};
const CUSTOM_META: CoinSetMeta = {
  desc: "Monte sua própria lista. Para capital até $300, sugerimos DOGE + XRP: ordens mínimas baratas que deixam a grade caber no orçamento.",
  perfil: "você define",
  minCapital: 0,
};

// Ordem mínima aprox. — fonte única em src/lib/validators.ts (compartilhada com tela da moeda).
const MIN_ORDER_USDT = SHARED_MIN;

// Sugestões de moedas para modo custom.
// União dos coin_sets do catálogo saneado — sem UNIUSDT (geo-bloqueado)
// e com SHIB1000USDT (sufixo é o formato correto do perpetual da Bybit).
const CUSTOM_SUGGESTIONS = [
  "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT",
  "DOGEUSDT", "SHIB1000USDT", "ADAUSDT", "LINKUSDT", "AVAXUSDT",
  "DOTUSDT", "ATOMUSDT", "NEARUSDT", "AAVEUSDT", "CRVUSDT",
];

const PRESET_RISK: Record<string, 1 | 2 | 3 | 4> = { faixa1: 1, faixa2: 2, faixa3: 3, faixa4: 4 };
const DEFAULT_ESTRATEGIA = "ai";

const MODO_TIP: Record<string, string> = {
  conservador: "Progressão suave, poucas camadas grandes. Ciclos raros, risco menor.",
  moderado: "Progressão padrão: camadas crescem ~1.5x. A mais equilibrada.",
  agressivo: "Camadas dobram (2x). Recupera rápido, consome orçamento rápido.",
  turbo: "A mais agressiva: camadas 2x com gatilhos mais próximos. Muitos ciclos, muito risco.",
  ai: "Progressão padrão: camadas crescem 1.5x. A mais equilibrada.",
  bull_ai: "Só compra (long). Para mercado em alta. TP maior por ciclo.",
  millionaire: "Camadas dobram de tamanho (2x). Recupera rápido, consome orçamento rápido.",
  multiplication: "A mais agressiva: camadas 2x com gatilhos mais próximos. Muitos ciclos, muito risco.",
};

// posicao efetiva conforme modo — decide os lados possíveis para a moeda.
// apenas_short (bear) → short. permitir_short → long+short (o filtro de tendência
// escolhe qual lado abre a cada ciclo). Caso contrário → long.
// hedge_mode controla se os dois lados ficam abertos AO MESMO TEMPO, não se o
// short existe: em one-way (ex.: Hyperliquid) posicao=long+short ainda é válido,
// só que só um lado por vez (o filtro de tendência resolve).
function effectivePosicao(modo: Modo | undefined, _hedge: boolean): "long" | "short" | "long+short" {
  if (modo?.apenas_short) return "short";
  if (modo?.permitir_short) return "long+short";
  return "long";
}

// Default de 1ª ordem por moeda no wizard custom: nunca abaixo do mínimo da exchange.
export function defaultFirstFor(symbol: string): number {
  return Math.max(5, minOrderFor(symbol));
}

function NewPortfolioWizard() {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [modos, setModos] = useState<Modo[]>([]);
  const [coinSets, setCoinSets] = useState<CoinSet[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [estrategias, setEstrategias] = useState<Estrategia[]>([]);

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

  const [maxSoOv, setMaxSoOv] = useState<number | null>(null);
  const [tpPctOv, setTpPctOv] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);
  const [usdBrl, setUsdBrl] = useState<number>(5.4);
  // Override do SaviSetup: quando aplicado, salvar() usa estas configs por moeda
  // (FO/SL/estratégia) em vez dos defaults uniformes.
  const [saviSetup, setSaviSetup] = useState<SetupResult | null>(null);

  // Prefill vindo de /estrategias (playbook ou otimizador) — capital + perfil pro SaviSetupCard.
  // Ler no primeiro render pra evitar 1º pintar 1000 e depois trocar.
  const [prefill, setPrefill] = useState<Prefill | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = sessionStorage.getItem(PREFILL_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(PREFILL_KEY);
      const p = JSON.parse(raw) as Prefill;
      if (!p || !Number.isFinite(p.capital) || p.capital <= 0) return null;
      return p;
    } catch { return null; }
  });
  useEffect(() => {
    if (!prefill) return;
    setCapital(prefill.capital);
    toast.info(`prefill ${prefill.origem ?? "estratégias"}: banca $${prefill.capital.toLocaleString("en-US")}, perfil ${prefill.perfil}`);
  }, [prefill]);


  function aplicarSaviSetup(s: SetupResult) {
    setSaviSetup(s);
    setPresetKey("custom");
    setUseCustom(true);
    setCapital(s.capitalUsd);
    setCustomCoins(s.moedas.map((m) => m.symbol).join(","));
    // Hyperliquid one-way: hedge nunca ativo em setups do SaviSetup.
    setHedgeMode(false);
    setCutLossPct(s.guards.equityGuardPct);
    setProfitPct(s.guards.profitGuardPct);
    setPerdaDiaPct(s.guards.perdaDiaPct);
    // Modo do wizard: mapeia estratégia SaviSetup → modo da UI (para navegação/exibição).
    // O engine lê estratégia da moeda diretamente; o modo aqui é rótulo.
    if (s.estrategia === "millionaire") setModo("agressivo");
    else if (s.estrategia === "bull_ai") setModo("bull");
    else setModo("moderado");
    if (!nome) setNome(`SaviSetup ${s.estrategia}${s.hedge ? " · hedge" : ""}`);
    setStep(3);
    toast.success("SaviSetup aplicado — revise no wizard e confirme.");
  }

  function limparSaviSetup() {
    setSaviSetup(null);
    toast.info("SaviSetup destravado — edite manualmente.");
  }


  useEffect(() => {
    (async () => {
      const [m, c, p, e] = await Promise.all([
        supabase.from("config_modos").select("*"),
        supabase.from("coin_sets").select("*").order("key"),
        supabase.from("presets").select("*").order("ordem_ui"),
        supabase.from("config_estrategias").select("*"),
      ]);
      setModos((m.data ?? []) as Modo[]);
      setCoinSets((c.data ?? []) as CoinSet[]);
      setPresets((p.data ?? []) as Preset[]);
      // Estratégias com sufixo `_lab` são exclusivas do sandbox e não aparecem aqui.
      setEstrategias(((e.data ?? []) as Estrategia[]).filter((x) => !isEstrategiaLab(x.estrategia)));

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
    setMaxSoOv(p.max_so_override != null ? Number(p.max_so_override) : null);
    setTpPctOv(p.tp_pct_override != null ? Number(p.tp_pct_override) : null);
    // Nome é 100% do usuário — não auto-preencher (evita sobrescrever "LAB Faixa 2" → "Faixa 2").
    // Se vazio no save, cai para o label do preset como fallback (ver salvar()).
  }

  const modoObj = modos.find((m) => m.modo === modo);
  const customCoinList = customCoins.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const symbols = useCustom
    ? customCoinList
    : (coinSets.find((c) => c.key === coinSetKey)?.symbols ?? []);
  const effMaxSo = maxSoOv ?? modoObj?.max_so ?? 0;
  const posicaoEfetiva = effectivePosicao(modoObj, hedgeMode);
  const defaultFirsts = symbols.map((s) => defaultFirstFor(s));
  const defaultEst = estrategias.find((e) => e.estrategia === DEFAULT_ESTRATEGIA);
  const saviBySymbol = new Map(saviSetup?.moedas.map((m) => [m.symbol, m]) ?? []);
  const defaultCfgs: MoedaConfig[] = symbols.map((symbol, idx) => {
    const savi = saviBySymbol.get(symbol);
    const first = savi?.firstOrderUsd ?? defaultFirsts[idx] ?? defaultFirstFor(symbol);
    return {
      portfolio_id: "",
      symbol,
      posicao: posicaoEfetiva,
      estrategia: saviSetup?.estrategia ?? DEFAULT_ESTRATEGIA,
      first_order_long_usd: first,
      first_order_short_usd: first,
      alavancagem: savi?.leverage ?? (saviSetup ? saviSetup.leverage : 2),
      sl_usd: savi?.stopLossUsd ?? null,
      dobrar_long: false,
      dobrar_short: false,
    };
  });

  // Orçamento pior caso = MARGEM (não notional). Para cada moeda, usa a estratégia
  // efetivamente configurada (SaviSetup pode ter escolhido "ai" em vez do default) e
  // divide o total da grade pela alavancagem — a mesma régua do allocator/engine.
  // Quando SaviSetup ativo, respeita as camadas da estratégia (não sobrescreve com
  // max_so do modo, que só existe fora do fluxo SaviSetup).
  const estByKey = Object.fromEntries(estrategias.map((e) => [e.estrategia, e]));
  const piorCaso = piorCasoMargemPortfolio(
    { hedge_mode: hedgeMode, max_so_override: saviSetup ? null : effMaxSo },
    defaultCfgs as any,
    estByKey as any,
  );
  const excede = piorCaso > capital;
  const orcPct = capital > 0 ? (piorCaso / capital) * 100 : 0;
  const noLimite = orcPct >= 85 && orcPct <= 100;
  const [aceitaLimite, setAceitaLimite] = useState(false);

  // Validação 9a — TP piso (bloqueante).
  const effTp = tpPctOv ?? modoObj?.tp_pct ?? 0;
  const tpAbaixoPiso = tpBelowFloor(effTp);

  const minFirstUsd = symbols.length ? Math.min(...defaultFirsts) : 0;
  const maxFirstUsd = symbols.length ? Math.max(...defaultFirsts) : 0;
  const firstOrderLabel = symbols.length === 0
    ? "$—"
    : minFirstUsd === maxFirstUsd ? `$${minFirstUsd}` : `$${minFirstUsd}–$${maxFirstUsd}`;

  // Universe HL (mainnet como referência — é onde o dinheiro real vai rodar).
  // fail-open: sem universe carregado, tudo passa; o engine ainda pausa moeda ausente.
  const hl = useHlUniverse("mainnet");
  const forasDoUniverse = hl.mainnet.size > 0
    ? symbols.filter((s) => !hl.mainnet.has(toHl(s)))
    : [];
  const setInteiroForaHl = !useCustom && symbols.length > 0 && forasDoUniverse.length === symbols.length;

  // SAVI-1 v2: se a estratégia efetiva restringe o universo (universo_permitido),
  // detectar pares fora — mesmo raciocínio do engine, mas antecipado no wizard.
  const estrategiaAlvo = saviSetup?.estrategia ?? DEFAULT_ESTRATEGIA;
  const estObj = estByKey[estrategiaAlvo] as any;
  const universoPermitido: string[] | null = Array.isArray(estObj?.universo_permitido) && estObj.universo_permitido.length > 0
    ? estObj.universo_permitido : null;
  const forasDoUniversoEst = universoPermitido
    ? symbols.filter((s) => !universoPermitido.includes(s))
    : [];

  const bloqueado = !defaultEst || excede || tpAbaixoPiso || (noLimite && !aceitaLimite) || forasDoUniverse.length > 0 || forasDoUniversoEst.length > 0;


  async function salvar() {
    if (forasDoUniverse.length > 0) {
      toast.error(`Pares fora da Hyperliquid mainnet: ${forasDoUniverse.join(", ")}. Remova antes de criar o portfólio.`);
      return;
    }
    if (forasDoUniversoEst.length > 0) {
      toast.error(`Estratégia "${estrategiaAlvo}" só aceita ${universoPermitido!.join(", ")}. Remova: ${forasDoUniversoEst.join(", ")}.`);
      return;
    }
    setSaving(true);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) throw new Error("Sem sessão");
      const nomeFinal = nome.trim() || (presets.find((x) => x.key === presetKey)?.label.split("·")[0].trim() ?? "Portfólio");

      const { data: p, error } = await supabase.from("portfolios").insert({
        user_id: user.user.id,
        nome: nomeFinal, capital_usd: capital, modo,
        preset_key: presetKey && presetKey !== "custom" ? presetKey : null,
        hedge_mode: hedgeMode,
        // base_pct_override é legado do wizard antigo; o engine não lê base_pct.
        base_pct_override: null,
        // Converte o modo escolhido para o campo que o engine realmente lê.
        // Quando SaviSetup ativo, o teto de camadas é o da própria estratégia (ai=6 → 5 SOs).
        // Sem essa trava, o modo (ex.: moderado.max_so=6) faria o engine rodar 7 SOs e
        // extrapolar o orçamento que o allocator dimensionou em 40% do capital.
        max_so_override: (() => {
          const saviEst = saviSetup ? estByKey[saviSetup.estrategia] : null;
          if (!saviEst) return effMaxSo;
          const teto = Math.max(1, Math.floor(Number(saviEst.camadas) || 1)) - 1;
          return Math.min(effMaxSo, teto);
        })(),
        tp_pct_override: tpPctOv,
        stop_loss_pct: stopLossPct,
        equity_guard_cut_loss_usd: capital * (cutLossPct / 100),
        profit_guard_transfer_at_usd: capital * (profitPct / 100),
        perda_maxima_dia_usd: capital * (perdaDiaPct / 100),
      }).select().single();
      if (error) throw error;
      // Sempre criar rows por lado (hedge real, ao estilo CoinTech2u).
      const estados = symbols.flatMap((symbol) => ([
        { portfolio_id: p.id, symbol, lado_hint: "long" },
        { portfolio_id: p.id, symbol, lado_hint: "short" },
      ]));
      const { error: e2 } = await supabase.from("moedas_estado").insert(estados);
      if (e2) throw e2;
      // Config por moeda. Se o SaviSetup foi aplicado, usa FO/SL/estratégia dele.
      // Caso contrário, defaults uniformes (alavancagem 2x, dobrar OFF, estratégia AI).
      // saviBySymbol já declarado no escopo do componente (usado por defaultCfgs).

      const cfgs = symbols.map((symbol) => {
        const savi = saviBySymbol.get(symbol);
        const first = savi?.firstOrderUsd ?? defaultFirstFor(symbol);
        return {
          portfolio_id: p.id, symbol,
          posicao: posicaoEfetiva,
          estrategia: saviSetup?.estrategia ?? DEFAULT_ESTRATEGIA,
          first_order_long_usd: first, first_order_short_usd: first,
          alavancagem: savi?.leverage ?? (saviSetup ? saviSetup.leverage : 2),
          sl_usd: savi?.stopLossUsd ?? null,
          dobrar_long: false, dobrar_short: false,
        };
      });
      const { error: e3 } = await supabase.from("moedas_config").insert(cfgs);
      if (e3) throw e3;

      toast.success(`Portfólio criado em DRY RUN${hedgeMode ? " · hedge" : ""}`);
      navigate({ to: "/portfolio/$id", params: { id: p.id } });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  function setCustomCoinList(list: string[]) {
    const normalized = Array.from(new Set(list.map((s) => s.trim().toUpperCase()).filter(Boolean)));
    setCustomCoins(normalized.join(","));
  }

  function toggleCustomCoin(symbol: string) {
    setCustomCoinList(customCoinList.includes(symbol)
      ? customCoinList.filter((s) => s !== symbol)
      : [...customCoinList, symbol]);
  }

  return (
    <div className="space-y-5">
      <button onClick={() => step === 1 ? navigate({ to: "/dashboard" }) : setStep((step - 1) as any)}
        className="flex items-center gap-1 text-xs text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]">
        <ChevronLeft size={14} /> voltar
      </button>

      {/* Progress nodes */}
      <div className="flex items-center gap-2">
        {[1, 2, 3].map((n, i) => (
          <div key={n} className="flex flex-1 items-center gap-2">
            <div className={`flex h-6 w-6 items-center justify-center rounded-full border transition ${
              n < step ? "border-[color:var(--accent-gold)] bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)]"
              : n === step ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]"
              : "border-[color:var(--border)] text-[color:var(--fg-muted)]"
            }`}>
              {n < step ? <Check size={12} strokeWidth={3} /> : <span className={`h-1.5 w-1.5 rounded-full ${n === step ? "bg-[color:var(--accent-gold)] gold-glow" : "bg-[color:var(--fg-muted)]"}`} />}
            </div>
            {i < 2 && <div className={`h-px flex-1 ${n < step ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--border)]"}`} />}
          </div>
        ))}
      </div>

      {step === 1 && (
        <div className="space-y-4">
          <SaviSetupCard onApply={aplicarSaviSetup} initialCapital={capital || 1000} initialPerfil={prefill?.perfil} />
          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-[color:var(--border)]" />
            <span className="text-[10px] caps text-[color:var(--fg-muted)]">ou configure manualmente</span>
            <div className="h-px flex-1 bg-[color:var(--border)]" />
          </div>
          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="caps text-[12px]">preset</h2>
            <p className="mt-1 text-xs text-[color:var(--fg-secondary)]">
              Faixas de capital baseadas em tabelas CoinTech2u adaptadas · alavancagem 2–3x.
            </p>
            <div className="mt-2 flex items-center justify-between">
              <p className="text-[10px] text-[color:var(--fg-muted)] caps">cotação de referência</p>
              <div className="flex items-center gap-1.5 text-[10px] text-[color:var(--fg-secondary)]">
                <span className="caps">usd/brl</span>
                <input
                  type="number"
                  step="0.01"
                  value={usdBrl}
                  onChange={(e) => setUsdBrl(Number(e.target.value) || 0)}
                  className="mono w-16 rounded-sm border border-[color:var(--border)] bg-[color:var(--background)] px-1.5 py-0.5 text-right text-[11px] outline-none focus:border-[color:var(--accent-gold)]"
                />
              </div>
            </div>
            <div className="mt-3 space-y-2">
              {presets.map((p) => {
                const risk = PRESET_RISK[p.key] ?? 2;
                const selected = presetKey === p.key;
                const rc = riskColor(risk);
                const capitalMatch = p.label.match(/\(([^)]+)\)$/);
                const capitalText = capitalMatch ? capitalMatch[1] : `$${p.capital_usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
                const brlValue = p.capital_usd * usdBrl;
                const brlText = `R$${brlValue.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
                const title = p.label.replace(/\s*\([^)]+\)$/, "").trim();
                return (
                  <button key={p.key} onClick={() => aplicarPreset(p.key)}
                    className={`relative flex w-full items-center gap-3 rounded-[10px] border py-[18px] pl-5 pr-4 text-left transition ${
                      selected
                        ? "border-[color:var(--accent-gold)]"
                        : "border-[color:var(--border)] hover:border-[color:var(--border-strong)]"
                    }`}
                    style={selected ? { background: "rgba(227,179,76,0.06)" } : undefined}
                  >
                    <span className="absolute inset-y-3 left-0 w-[3px] rounded-full" style={{ background: rc }} />
                    <div className="flex-1 min-w-0">
                      <div className="caps text-[12px]">{title}</div>
                      <div className="mt-[6px] text-[11px] text-[color:var(--fg-secondary)]">{p.descricao}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex flex-col items-end leading-tight">
                        <span className="font-mono text-[18px] text-[color:var(--foreground)]">{brlText}</span>
                        <span className="font-mono text-[10px] text-[color:var(--fg-muted)]">{capitalText}</span>
                      </div>
                      {selected && <Check size={14} strokeWidth={3} className="text-[color:var(--accent-gold)]" />}
                    </div>
                  </button>
                );
              })}
              <button onClick={() => aplicarPreset("custom")}
                className={`w-full rounded-[10px] border py-[13px] px-4 text-left transition ${
                  presetKey === "custom" ? "border-[color:var(--accent-gold)]" : "border-[color:var(--border)] border-dashed hover:border-[color:var(--border-strong)]"
                }`}
                style={presetKey === "custom" ? { background: "rgba(227,179,76,0.06)" } : undefined}
              >
                <div className="caps text-[12px]">custom</div>
                <div className="mt-[6px] text-[11px] text-[color:var(--fg-secondary)]">Configuração livre — escolha modo, moedas e guards manualmente.</div>
              </button>
            </div>
          </div>

          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5 space-y-3">
            <div>
              <label className="caps text-[10px] text-[color:var(--fg-secondary)]">nome</label>
              <input value={nome} onChange={(e) => setNome(e.target.value)}
                placeholder="ex: Portfolio Principal"
                className="mt-1.5 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 text-sm outline-none transition focus:border-[color:var(--accent-gold)]" />
            </div>
            <div>
              <label className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center">
                capital (usd)
                <InfoTip text="Quanto do seu saldo na exchange este portfólio pode usar. O robô nunca opera acima disso." />
              </label>
              <input type="number" min={10} inputMode="numeric"
                value={capital === 0 ? "" : capital}
                onChange={(e) => setCapital(e.target.value === "" ? 0 : Number(e.target.value))}
                className="mono mt-1.5 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 text-sm outline-none transition focus:border-[color:var(--accent-gold)]" />
              <Helper>É o teto do portfólio — nenhuma soma de camadas pode ultrapassar isso.</Helper>
            </div>
          </div>

          <button disabled={!nome || capital < 10 || !presetKey} onClick={() => setStep(2)}
            className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px disabled:opacity-40 disabled:hover:translate-y-0">
            Continuar
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="caps text-[12px]">modo</h2>
            <div className="mt-3 grid gap-2">
              {MODOS_META.map((m) => (
                <button key={m.key} onClick={() => setModo(m.key)}
                  className={`flex items-center justify-between rounded-[10px] border p-3 text-left transition ${
                    modo === m.key ? "border-[color:var(--accent-gold)]" : "border-[color:var(--border)] hover:border-[color:var(--border-strong)]"
                  }`}
                  style={modo === m.key ? { background: "rgba(227,179,76,0.06)" } : undefined}
                >
                  <div className="flex-1">
                    <div className={`caps text-[12px] ${m.color} flex items-center`}>
                      {m.label}
                      <InfoTip text={MODO_TIP[m.key] ?? m.desc} />
                    </div>
                    <div className="mt-0.5 text-[11px] text-[color:var(--fg-secondary)]">{m.desc}</div>
                  </div>
                  <RiskDots risk={m.risk} />
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="caps text-[12px]">moedas</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {coinSets.map((c) => (
                <button key={c.key} onClick={() => { setCoinSetKey(c.key); setUseCustom(false); }}
                  className={`rounded-[8px] border px-3 py-1.5 caps text-[10px] transition ${
                    !useCustom && coinSetKey === c.key ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)] hover:border-[color:var(--border-strong)]"
                  }`}
                  style={!useCustom && coinSetKey === c.key ? { background: "rgba(227,179,76,0.06)" } : undefined}
                >
                  {c.label}
                </button>
              ))}
              <button onClick={() => setUseCustom(true)}
                className={`rounded-[8px] border border-dashed px-3 py-1.5 caps text-[10px] transition ${
                  useCustom ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"
                }`}
              >
                custom
              </button>
            </div>

            {(() => {
              const meta = useCustom ? CUSTOM_META : COIN_SET_META[coinSetKey];
              const setLabel = useCustom ? "custom" : (coinSets.find((c) => c.key === coinSetKey)?.label ?? coinSetKey);
              if (!meta) return null;
              const abaixo = !useCustom && meta.minCapital > 0 && capital < meta.minCapital;
              return (
                <div className="mt-3 rounded-[10px] border p-[14px] space-y-1.5"
                  style={{ background: "#0E1219", borderColor: "#1C2230" }}>
                  <div className="text-[12px] text-[color:var(--foreground)]">
                    <span className="caps text-[10px] text-[color:var(--fg-secondary)] mr-1.5">{setLabel}</span>
                    <span className="text-[color:var(--fg-secondary)]">{meta.desc}</span>
                  </div>
                  <div className="text-[11px] text-[color:var(--fg-secondary)]">
                    <span className="caps text-[10px] text-[color:var(--fg-muted)]">perfil:</span> {meta.perfil}
                  </div>
                  <div className="text-[11px] text-[color:var(--fg-secondary)]">
                    <span className="caps text-[10px] text-[color:var(--fg-muted)]">capital sugerido:</span>{" "}
                    <span className="mono">{useCustom ? "conforme as moedas" : `$${meta.minCapital}+`}</span>
                  </div>
                  {abaixo && (
                    <div className="mt-2 rounded-[6px] border px-2.5 py-2 text-[11px]"
                      style={{ borderColor: "rgba(227,179,76,0.35)", background: "rgba(227,179,76,0.06)", color: "#E3B34C" }}>
                      Seu capital de <span className="mono">${capital.toLocaleString("en-US")}</span> é inferior ao sugerido para este set — o orçamento de pior caso pode não caber. Considere um set menor ou o Custom.
                    </div>
                  )}
                </div>
              );
            })()}

            {useCustom ? (
              <>
                <div className="mt-3 min-h-[44px] rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-2.5 py-2">
                  {customCoinList.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {customCoinList.map((coin) => (
                        <button
                          key={coin}
                          type="button"
                          onClick={() => setCustomCoinList(customCoinList.filter((s) => s !== coin))}
                          className="mono inline-flex items-center gap-1 rounded-sm border border-[color:var(--accent-gold)] px-2 py-1 text-[10px] text-[color:var(--accent-gold)] transition hover:border-[color:var(--loss)] hover:text-[color:var(--loss)]"
                          style={{ background: "rgba(227,179,76,0.06)" }}
                          aria-label={`Remover ${coin}`}
                        >
                          {coin.replace("USDT", "")}
                          <X size={11} strokeWidth={2.5} />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="py-1.5 text-[11px] text-[color:var(--fg-muted)]">Clique nas moedas abaixo para adicionar.</div>
                  )}
                </div>
                <div className="mt-3">
                  <div className="caps text-[10px] text-[color:var(--fg-muted)] mb-1.5">disponíveis · ordem mínima aprox.</div>
                  <div className="flex flex-wrap gap-1">
                    {CUSTOM_SUGGESTIONS.map((s) => {
                      const already = customCoinList.includes(s);
                      const min = MIN_ORDER_USDT[s];
                      const cabe = capital >= (min ?? 0) * 3;
                      const inUniverse = hl.mainnet.size === 0 || hl.mainnet.has(toHl(s));
                      return (
                        <button key={s}
                          type="button"
                          onClick={() => inUniverse && toggleCustomCoin(s)}
                          disabled={!inUniverse}
                          className={`rounded-sm border px-2 py-0.5 text-[10px] transition ${
                            !inUniverse
                              ? "border-[color:var(--border)] text-[color:var(--fg-muted)] opacity-40 cursor-not-allowed"
                              : already
                                ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]"
                                : "border-[color:var(--border)] text-[color:var(--fg-secondary)] hover:border-[color:var(--border-strong)]"
                          }`}
                          style={already && inUniverse ? { background: "rgba(227,179,76,0.06)" } : undefined}
                          title={!inUniverse ? "indisponível na Hyperliquid mainnet" : (min ? `min ~$${min}` : undefined)}
                        >
                          <span className="mono">{s.replace("USDT", "")}</span>
                          {min ? <span className={`mono ml-1 ${cabe ? "text-[color:var(--fg-muted)]" : "text-[color:var(--loss)]"}`}>~${min}</span> : null}
                          {!inUniverse && <HlBadge ok={false} env="mainnet" />}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[10px] text-[color:var(--fg-muted)]">
                    Ordem mínima ≈ notional inicial exigido pela exchange. Pares em cinza não existem na Hyperliquid mainnet.
                  </p>
                </div>
              </>
            ) : (
              <div className="mt-3 flex flex-wrap gap-1">
                {symbols.map((c) => {
                  const inUniverse = hl.mainnet.size === 0 || hl.mainnet.has(toHl(c));
                  return (
                    <span key={c}
                      className={`mono rounded-sm border px-2 py-0.5 text-[10px] ${inUniverse ? "border-[color:var(--border)] text-[color:var(--fg-secondary)]" : "border-[color:var(--loss)]/40 text-[color:var(--loss)]"}`}
                      title={inUniverse ? undefined : "indisponível na Hyperliquid mainnet"}>
                      {c}
                      {!inUniverse && <HlBadge ok={false} env="mainnet" />}
                    </span>
                  );
                })}
                {setInteiroForaHl && (
                  <div className="mt-2 w-full rounded-[6px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 px-2.5 py-2 text-[11px] text-[color:var(--loss)]">
                    Nenhum par deste set está listado na Hyperliquid mainnet. Escolha outro set ou use Custom.
                  </div>
                )}
                {!setInteiroForaHl && forasDoUniverse.length > 0 && (
                  <div className="mt-2 w-full rounded-[6px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold)]/5 px-2.5 py-2 text-[11px] text-[color:var(--accent-gold)]">
                    Pares fora do universe Hyperliquid mainnet: <span className="mono">{forasDoUniverse.join(", ")}</span>. Use Custom pra remover — o engine pausaria essas moedas quando ligado em real.
                  </div>
                )}
              </div>
            )}
          </div>



          <button onClick={() => setStep(3)}
            className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px">
            Continuar
          </button>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          {/* Spec sheet */}
          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="caps text-[12px]">resumo</h2>
            <dl className="mt-3 divide-y divide-[color:var(--hairline)] text-sm">
              <div className="flex items-center justify-between py-2.5 gap-3">
                <dt className="caps text-[10px] text-[color:var(--fg-secondary)]">nome</dt>
                <input
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  className="min-w-0 flex-1 max-w-[65%] rounded-[8px] border border-[color:var(--hairline)] bg-transparent px-2 py-1 text-right text-sm focus:border-[color:var(--accent-gold)] focus:outline-none"
                  placeholder="nome do portfólio"
                />
              </div>
              <SpecRow label="capital" value={`$${capital.toLocaleString("en-US")}`} mono />
              <SpecRow label="modo" value={MODOS_META.find((m) => m.key === modo)?.label ?? modo} />
              <SpecRow label="moedas" value={`${symbols.length}${hedgeMode ? " × 2 (hedge)" : ""}`} mono />
              {(maxSoOv != null || tpPctOv != null) && (
                <SpecRow label="overrides"
                  mono
                  value={[
                    maxSoOv != null ? `so ${maxSoOv}` : null,
                    tpPctOv != null ? `tp ${tpPctOv}%` : null,
                  ].filter(Boolean).join(" · ")} />
              )}
            </dl>
          </div>

          {/* Hedge toggle — travado quando SaviSetup ativo (Hyperliquid one-way) */}
          {saviSetup ? (
            <div className="rounded-[14px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold)]/5 p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="caps text-[12px] text-[color:var(--accent-gold)]">hedge mode · travado</h2>
                  <p className="mt-1 text-[11px] text-[color:var(--fg-secondary)]">
                    Hyperliquid opera em modo one-way (netted) — hedge indisponível. Setup em solo com freio de correlação ativo.
                  </p>
                </div>
                <button type="button" onClick={limparSaviSetup}
                  className="rounded-[6px] border border-[color:var(--border)] px-2 py-1 text-[10px] caps text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">
                  editar manualmente
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="caps text-[12px] flex items-center">
                    hedge mode
                    <InfoTip slug="hedge" text="Liga um grid comprado E um vendido ao mesmo tempo em cada moeda. Lucra dos dois lados na lateralização, mas dobra o orçamento necessário." />
                  </h2>
                  <p className="mt-1 text-[11px] text-[color:var(--fg-secondary)]">Long + short simultâneos por moeda. Dobra ciclos e orçamento.</p>
                </div>
                <PillSwitch value={hedgeMode} onChange={setHedgeMode} />
              </div>
              {hedgeMode && (
                <p className="mt-3 text-[11px] text-[color:var(--accent-gold)]">
                  Experimental · valide one-way por 2–4 semanas antes de usar em capital sério.
                </p>
              )}
            </div>
          )}


          {/* Budget bar */}
          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <div className="flex items-center justify-between">
              <div className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center">
                orçamento pior caso
                <InfoTip text="Soma de todas as camadas usando a mesma função do motor: 1ª ordem da moeda + estratégia AI + override de SO do portfólio. Precisa caber no capital, senão as últimas camadas falham por falta de saldo." />
              </div>
              <div className={`mono text-2xl font-medium ${excede ? "text-[color:var(--loss)]" : "text-[color:var(--foreground)]"}`}>
                ${piorCaso.toLocaleString("en-US", { maximumFractionDigits: 0 })}
              </div>
            </div>
            <div className="relative mt-3 h-2 overflow-hidden rounded-full bg-[color:var(--surface-muted)]">
              <div className="absolute inset-y-0 left-0 rounded-full transition-all"
                style={{
                  width: `${Math.min(100, (piorCaso / capital) * 100)}%`,
                  background: excede ? "var(--loss)" : "var(--accent-gold)",
                }}
              />
              <div className="absolute inset-y-0 w-px bg-[color:var(--foreground)]/60" style={{ left: "100%" }} />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[color:var(--fg-muted)]">
              <span>0</span>
              <span>capital ${capital.toLocaleString("en-US")}</span>
            </div>
            {excede && (
              <p className="mt-3 text-[11px] text-[color:var(--loss)]">
                No pior cenário, as últimas camadas não teriam saldo. Reduza moedas, desative hedge ou escolha modo mais conservador.
              </p>
            )}
            {noLimite && !excede && (
              <label className="mt-3 flex items-start gap-2 rounded-[8px] border border-[color:var(--accent-gold)]/40 bg-[color:var(--accent-gold-soft)] p-2.5 text-[11px] text-[color:var(--accent-gold)] cursor-pointer">
                <input type="checkbox" checked={aceitaLimite} onChange={(e) => setAceitaLimite(e.target.checked)} className="mt-0.5" />
                <span>Orçamento em {orcPct.toFixed(0)}% do capital — sem folga para variação. Entendo que estou no limite.</span>
              </label>
            )}
          </div>

          {/* Risk sliders */}
          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="caps text-[12px]">risco e guards</h2>
            <div className="mt-3 space-y-4 text-sm">
              {saviSetup ? (
                <div className="rounded-[8px] border border-[color:var(--accent-gold)]/30 bg-[color:var(--accent-gold)]/5 p-3 text-[11px] text-[color:var(--fg-secondary)]">
                  <div className="caps text-[10px] text-[color:var(--accent-gold)]">stop loss · sl_usd por moeda (SaviSetup)</div>
                  <ul className="mt-1.5 mono space-y-0.5">
                    {saviSetup.moedas.map((m) => (
                      <li key={m.symbol}>· {m.symbol.replace("USDT", "")}: ${m.stopLossUsd.toFixed(2)}</li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-[10px] text-[color:var(--fg-muted)]">SL em USD absoluto (não %). Para trocar por SL %, clique em "editar manualmente" acima.</p>
                </div>
              ) : (
                <Slider label="stop loss por moeda" value={stopLossPct} onChange={setStopLossPct} min={3} max={15} suffix="%"
                  slug="sl"
                  helper={`Ciclo é cortado se cair ~${stopLossPct}% do preço médio ≈ perda de ~$${((capital * stopLossPct) / 100 / Math.max(1, symbols.length)).toFixed(0)} por ciclo no pior caso.`} />
              )}

              <Slider label="cut loss (equity ≤)" value={cutLossPct} onChange={setCutLossPct} min={30} max={95} suffix="%"
                slug="equity-guard"
                helper={`Se o portfólio cair até $${((capital * cutLossPct) / 100).toFixed(0)}, o robô fecha tudo e para sozinho. Sua perda máxima absoluta.`} />
              <Slider label="profit transfer (equity ≥)" value={profitPct} onChange={setProfitPct} min={105} max={200} suffix="%"
                slug="profit-guard"
                helper={`Ao atingir $${((capital * profitPct) / 100).toFixed(0)}, o lucro é transferido para sua Funding wallet — fora do alcance do robô.`} />
              <Slider label="perda máxima do dia" value={perdaDiaPct} onChange={setPerdaDiaPct} min={2} max={30} suffix="% do capital"
                slug="circuit-breaker"
                helper={`Se os stops do dia somarem $${((capital * perdaDiaPct) / 100).toFixed(0)}, o robô pausa por 24h. Evita dia de fúria do mercado.`} />
            </div>
          </div>


          {/* V4 · item 9a — TP piso bloqueante */}
          {tpAbaixoPiso && (
            <div className="rounded-[14px] border border-[color:var(--loss)]/40 bg-[color:var(--loss)]/5 p-4 text-[12px] text-[color:var(--loss)] flex items-start gap-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-medium">TP abaixo do piso de custos</div>
                <div className="mt-1 text-[11px]">
                  TP efetivo <span className="mono">{effTp}%</span> &lt; piso <span className="mono">{TP_FLOOR_PCT}%</span> (2× taker+maker ida+volta ≈ 0.075%). Toda ordem sairia no negativo. Ajuste o override de TP ou escolha outro modo.
                </div>
              </div>
            </div>
          )}

          {/* V4 · item 8 — transparência dos defaults; quando SaviSetup ativo, mostra valores herdados por moeda */}
          <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <div className="flex items-center justify-between">
              <h2 className="caps text-[12px]">padrões por moeda <InfoTip text="Valores aplicados automaticamente. Você edita cada um depois em /portfolio/:id/coin/:symbol." /></h2>
              {saviSetup && (
                <button type="button" onClick={limparSaviSetup}
                  className="rounded-[6px] border border-[color:var(--border)] px-2 py-0.5 text-[9px] caps text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">
                  editar manualmente
                </button>
              )}
            </div>
            {saviSetup ? (
              <>
                <dl className="mt-3 divide-y divide-[color:var(--hairline)] text-[12px]">
                  <SpecRow label="estratégia" value={saviSetup.estrategia} />
                  <SpecRow label="leverage médio" value={`${saviSetup.leverage}x`} mono />
                  <SpecRow label="modo execução" value="one-way (Hyperliquid)" />
                </dl>
                <div className="mt-3 rounded-[8px] border border-[color:var(--hairline)] overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead className="bg-[color:var(--surface-muted)] text-[10px] caps text-[color:var(--fg-muted)]">
                      <tr>
                        <th className="px-2 py-1.5 text-left">moeda</th>
                        <th className="px-2 py-1.5 text-right">1ª ordem</th>
                        <th className="px-2 py-1.5 text-right">sl_usd</th>
                        <th className="px-2 py-1.5 text-right">lev</th>
                      </tr>
                    </thead>
                    <tbody className="mono">
                      {saviSetup.moedas.map((m) => (
                        <tr key={m.symbol} className="border-t border-[color:var(--hairline)]">
                          <td className="px-2 py-1.5">{m.symbol.replace("USDT", "")}</td>
                          <td className="px-2 py-1.5 text-right">${m.firstOrderUsd.toFixed(2)}</td>
                          <td className="px-2 py-1.5 text-right text-[color:var(--fg-secondary)]">${m.stopLossUsd.toFixed(2)}</td>
                          <td className="px-2 py-1.5 text-right text-[color:var(--fg-secondary)]">{m.leverage}x</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[10px] text-[color:var(--fg-muted)]">
                  Valores herdados do SaviSetup — read-only. Salvos em moedas_config.alavancagem e sl_usd.
                </p>
              </>
            ) : (
              <>
                <dl className="mt-3 divide-y divide-[color:var(--hairline)] text-[12px]">
                  <SpecRow label="1ª ordem (long/short)" value={firstOrderLabel} mono />
                  <SpecRow label="alavancagem" value="2x" mono />
                  <SpecRow label="dobrar 1ª ordem" value="off" />
                  <SpecRow label="estratégia" value="AI (padrão CoinTech2u)" />
                </dl>
                {symbols.length > 0 && minFirstUsd !== maxFirstUsd && (
                  <ul className="mt-2 text-[10px] mono text-[color:var(--fg-muted)] space-y-0.5">
                    {symbols.map((s) => (
                      <li key={s}>· {s}: ${defaultFirstFor(s)}</li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 text-[10px] text-[color:var(--fg-muted)]">
                  1ª ordem = max($5, mínimo da exchange). Editáveis por moeda depois de criado.
                </p>
              </>
            )}
          </div>


          <button onClick={salvar} disabled={saving || symbols.length === 0 || bloqueado}
            className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px disabled:opacity-40 disabled:hover:translate-y-0 disabled:cursor-not-allowed">
            {saving
              ? "criando..."
              : bloqueado
                ? (excede ? "Orçamento excede capital — ajuste"
                   : !defaultEst ? "Carregando estratégia..."
                   : tpAbaixoPiso ? "TP abaixo do piso — ajuste"
                  : "Confirme o aviso acima")
                : "criar em dry run"}
          </button>
        </div>
      )}
    </div>
  );
}

function SpecRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <dt className="caps text-[10px] text-[color:var(--fg-secondary)]">{label}</dt>
      <dd className={`text-sm ${mono ? "mono" : ""}`}>{value}</dd>
    </div>
  );
}

function Slider({ label, value, onChange, min, max, suffix, slug, helper }:
  { label: string; value: number; onChange: (v: number) => void; min: number; max: number; suffix: string; slug?: string; helper?: string }) {
  return (
    <div>
      <div className="flex justify-between text-[11px]">
        <span className="caps text-[10px] text-[color:var(--fg-secondary)] flex items-center">
          {label}
          {slug && <InfoTip slug={slug} />}
        </span>
        <span className="mono text-[color:var(--foreground)]">{value}{suffix}</span>
      </div>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1.5 w-full accent-[color:var(--accent-gold)]" />
      {helper && <Helper>{helper}</Helper>}
    </div>
  );
}

function PillSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)}
      className={`relative h-6 w-11 rounded-full transition ${value ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--border)]"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-[color:var(--background)] transition-transform ${value ? "translate-x-[22px]" : "translate-x-0.5"}`} />
    </button>
  );
}
