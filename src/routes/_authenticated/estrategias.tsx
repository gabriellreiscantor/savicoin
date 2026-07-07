import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, BookMarked, Info, Sparkles } from "lucide-react";
import { PLAYBOOKS, scaleSub, findPlaybookForCapital, perfilColor, type Playbook, type PlaybookSub } from "@/lib/playbooks";
import { InfoTip } from "@/lib/glossary";
import {
  optimizeBank, rulerScale, anatomiaLucro, PERFIS,
  type Perfil, type Otimizado,
} from "@/lib/optimizer";

export const Route = createFileRoute("/_authenticated/estrategias")({
  ssr: false,
  component: EstrategiasPage,
});

function EstrategiasPage() {
  const navigate = useNavigate();
  const [capital, setCapital] = useState<number>(500);
  const [usdBrl, setUsdBrl] = useState<number>(5.4);
  const [hedge, setHedge] = useState<boolean>(false);
  const [perfil, setPerfil] = useState<Perfil>("moderado");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [openAnat, setOpenAnat] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const otim = useMemo(() => optimizeBank(capital || 0, perfil, hedge), [capital, perfil, hedge]);
  const ruler = useMemo(() => rulerScale(perfil, hedge), [perfil, hedge]);


  const matchKey = useMemo(() => findPlaybookForCapital(capital)?.key ?? null, [capital]);

  useEffect(() => {
    if (!matchKey) return;
    setOpenKey(matchKey);
    const el = cardRefs.current[matchKey];
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [matchKey]);

  async function aplicar(pb: Playbook, sub: PlaybookSub) {
    const key = `${pb.key}:${sub.sub_key}`;
    setApplying(key);
    try {
      const scaled = scaleSub(sub, capital > 0 ? capital : sub.capital_usd);
      const { data: userRes } = await supabase.auth.getUser();
      if (!userRes.user) throw new Error("Sem sessão");

      const nome = pb.subs.length > 1
        ? `${pb.nome} · ${sub.sub_label}`
        : pb.nome;

      const { data: p, error } = await supabase.from("portfolios").insert({
        user_id: userRes.user.id,
        nome,
        capital_usd: scaled.capital_usd,
        modo: scaled.modo_base,
        preset_key: null,
        hedge_mode: scaled.hedge_mode,
        stop_loss_pct: 6,
        equity_guard_cut_loss_usd: scaled.cut_loss_usd,
        profit_guard_transfer_at_usd: scaled.meta_saque_usd,
        perda_maxima_dia_usd: scaled.perda_dia_usd,
      }).select().single();
      if (error) throw error;

      // Sempre criar rows por lado.
      const estados = scaled.coins.flatMap((row) => ([
        { portfolio_id: p.id, symbol: row.symbol, lado_hint: "long" as const },
        { portfolio_id: p.id, symbol: row.symbol, lado_hint: "short" as const },
      ]));
      const { error: e2 } = await supabase.from("moedas_estado").insert(estados);
      if (e2) throw e2;

      const cfgs = scaled.coins.map((row) => ({
        portfolio_id: p.id,
        symbol: row.symbol,
        posicao: row.posicao,
        estrategia: row.estrategia,
        first_order_long_usd: row.first_order_long_usd || 5,
        first_order_short_usd: row.first_order_short_usd || 5,
        alavancagem: row.alavancagem,
        sl_usd: row.sl_usd,
        dobrar_long: false,
        dobrar_short: false,
      }));
      const { error: e3 } = await supabase.from("moedas_config").insert(cfgs);
      if (e3) throw e3;

      toast.success(`Playbook ${pb.key} · ${pb.nome} aplicado em DRY RUN`);
      navigate({ to: "/portfolio/$id", params: { id: p.id } });
    } catch (err: any) {
      toast.error(err.message ?? "Falha ao aplicar playbook");
    } finally {
      setApplying(null);
    }
  }

  async function aplicarOtimizado() {
    setApplying("__otim__");
    try {
      const { data: userRes } = await supabase.auth.getUser();
      if (!userRes.user) throw new Error("Sem sessão");
      const p = PERFIS[perfil];
      const modo_base = perfil === "conservador" ? "safe" : "moderado";
      const { data: port, error } = await supabase.from("portfolios").insert({
        user_id: userRes.user.id,
        nome: `Otimizado · $${capital.toLocaleString("en-US")}`,
        capital_usd: capital,
        modo: modo_base,
        preset_key: null,
        hedge_mode: hedge,
        stop_loss_pct: p.sl_pct,
        equity_guard_cut_loss_usd: capital * 0.7,
        profit_guard_transfer_at_usd: capital * 1.3,
        perda_maxima_dia_usd: capital * 0.06,
      }).select().single();
      if (error) throw error;
      const estados = otim.moedas.flatMap((sym) => ([
        { portfolio_id: port.id, symbol: sym, lado_hint: "long" as const },
        { portfolio_id: port.id, symbol: sym, lado_hint: "short" as const },
      ]));
      const { error: e2 } = await supabase.from("moedas_estado").insert(estados);
      if (e2) throw e2;
      const cfgs = otim.moedas.map((sym) => ({
        portfolio_id: port.id, symbol: sym,
        posicao: hedge ? "long+short" : "long",
        estrategia: modo_base,
        first_order_long_usd: otim.first_order,
        first_order_short_usd: hedge ? otim.first_order : 0,
        alavancagem: 2, sl_usd: otim.first_order * 2,
        dobrar_long: false, dobrar_short: false,
      }));
      const { error: e3 } = await supabase.from("moedas_config").insert(cfgs);
      if (e3) throw e3;
      toast.success(`Portfólio otimizado criado com ${otim.n_moedas} moeda(s) · DRY RUN`);
      navigate({ to: "/portfolio/$id", params: { id: port.id } });
    } catch (err: any) {
      toast.error(err.message ?? "Falha ao aplicar otimizado");
    } finally { setApplying(null); }
  }


  return (
    <div className="space-y-5 pb-8">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <BookMarked size={16} className="text-[color:var(--accent-gold)]" />
          <h1 className="caps text-[13px]">estratégias</h1>
        </div>
        <p className="mt-1 text-xs text-[color:var(--fg-secondary)]">
          Playbooks por faixa de capital — configuração pronta em 1 toque.
        </p>
      </div>

      {/* Otimizador de banca */}
      <OptimizerCard
        capital={capital} setCapital={setCapital}
        usdBrl={usdBrl} setUsdBrl={setUsdBrl}
        hedge={hedge} setHedge={setHedge}
        perfil={perfil} setPerfil={setPerfil}
        otim={otim} ruler={ruler} matchKey={matchKey}
        onAplicar={() => aplicarOtimizado()}
        applying={applying === "__otim__"}
      />


      {/* Playbooks */}
      <div className="space-y-3">
        {PLAYBOOKS.map((pb) => {
          const isMatch = matchKey === pb.key;
          const dim = matchKey && !isMatch;
          const open = openKey === pb.key;
          return (
            <div
              key={pb.key}
              ref={(el) => { cardRefs.current[pb.key] = el; }}
              className="rounded-[14px] border transition"
              style={{
                borderColor: isMatch ? "var(--accent-gold)" : "var(--border)",
                background: "var(--card)",
                opacity: dim ? 0.6 : 1,
                boxShadow: isMatch ? "0 0 0 1px var(--accent-gold) inset" : undefined,
              }}
            >
              {/* Header */}
              <button
                onClick={() => setOpenKey(open ? null : pb.key)}
                className="flex w-full items-center gap-3 px-5 py-4 text-left"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="mono text-[11px] text-[color:var(--fg-muted)]">{pb.key}</span>
                    <span className="caps text-[12px]">{pb.nome}</span>
                    <span
                      className="rounded-sm border px-1.5 py-0.5 caps text-[9px]"
                      style={{
                        borderColor: perfilColor(pb.perfil_tone),
                        color: perfilColor(pb.perfil_tone),
                      }}
                    >
                      {pb.perfil}
                    </span>
                  </div>
                  <div className="mt-1.5 mono text-[11px] text-[color:var(--fg-secondary)]">
                    {pb.faixa_label}
                  </div>
                  <div className="mt-1 text-[11px] text-[color:var(--fg-secondary)] line-clamp-2">
                    {pb.racional}
                  </div>
                </div>
                {open
                  ? <ChevronUp size={16} className="text-[color:var(--fg-muted)]" />
                  : <ChevronDown size={16} className="text-[color:var(--fg-muted)]" />}
              </button>

              {open && (
                <div className="border-t border-[color:var(--hairline)] px-5 py-4 space-y-5">
                  {pb.subs.map((sub) => {
                    const scaled = scaleSub(sub, capital > 0 ? capital : sub.capital_usd);
                    const budgetPct = Math.min(100, (scaled.pior_caso_usd / Math.max(1, scaled.capital_usd)) * 100);
                    const budgetExceeds = scaled.pior_caso_usd > scaled.capital_usd;
                    const applyKey = `${pb.key}:${sub.sub_key}`;
                    return (
                      <div key={sub.sub_key} className="space-y-3">
                        {pb.subs.length > 1 && (
                          <div className="caps text-[10px] text-[color:var(--accent-gold)]">
                            {sub.sub_label} · <span className="mono">${sub.capital_usd.toLocaleString("en-US")}</span>
                          </div>
                        )}

                        {/* Config table */}
                        <div className="overflow-x-auto rounded-[8px] border border-[color:var(--hairline)]">
                          <table className="w-full text-[11px]">
                            <thead>
                              <tr className="border-b border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40">
                                <Th>moeda</Th>
                                <Th>estratégia</Th>
                                <Th>posição</Th>
                                <Th right>1ª ordem</Th>
                                <Th right>alav.</Th>
                                <Th right>sl</Th>
                              </tr>
                            </thead>
                            <tbody>
                              {scaled.coins.map((row) => (
                                <tr key={row.symbol} className="border-b border-[color:var(--hairline)] last:border-0">
                                  <Td><span className="mono">{row.symbol.replace("USDT", "")}</span></Td>
                                  <Td>{row.estrategia_label}</Td>
                                  <Td>{row.posicao_label}</Td>
                                  <Td right>
                                    <span className="mono">
                                      {row.posicao === "long+short"
                                        ? `$${row.first_order_long_usd}/$${row.first_order_short_usd}`
                                        : `$${row.first_order_long_usd}`}
                                    </span>
                                  </Td>
                                  <Td right><span className="mono">{row.alavancagem}x</span></Td>
                                  <Td right><span className="mono">${row.sl_usd}</span></Td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Budget bar */}
                        <div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="caps text-[10px] text-[color:var(--fg-secondary)]">
                              orçamento pior caso
                            </span>
                            <span className={`mono ${budgetExceeds ? "text-[color:var(--loss)]" : "text-[color:var(--foreground)]"}`}>
                              ${scaled.pior_caso_usd.toLocaleString("en-US")} de ${scaled.capital_usd.toLocaleString("en-US")}
                            </span>
                          </div>
                          <div className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-[color:var(--surface-muted)]">
                            <div
                              className="absolute inset-y-0 left-0 rounded-full"
                              style={{
                                width: `${budgetPct}%`,
                                background: budgetExceeds ? "var(--loss)" : "var(--accent-gold)",
                              }}
                            />
                          </div>
                          <p className="mt-1 text-[10px] text-[color:var(--fg-muted)]">
                            {sub.camadas} camadas por moeda{sub.hedge_mode ? " · hedge (long + short)" : ""}
                          </p>
                        </div>

                        {/* Guards */}
                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <Guard label="cut loss" value={`$${scaled.cut_loss_usd.toLocaleString("en-US")}`} />
                          <Guard label="meta saque" value={`$${scaled.meta_saque_usd.toLocaleString("en-US")}`} />
                          <Guard label="perda / dia" value={`$${scaled.perda_dia_usd.toLocaleString("en-US")}`} />
                        </div>

                        {/* Anatomia do lucro */}
                        <AnatomiaCard
                          open={openAnat === applyKey}
                          onToggle={() => setOpenAnat(openAnat === applyKey ? null : applyKey)}
                          first={(scaled.coins[0]?.first_order_long_usd || 5)}
                          n_moedas={scaled.coins.length}
                          banca={scaled.capital_usd}
                          hedge={scaled.hedge_mode}
                          perfil={perfil}
                        />


                        {/* Apply button */}
                        <button
                          disabled={applying === applyKey}
                          onClick={() => aplicar(pb, sub)}
                          className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px disabled:opacity-50 disabled:hover:translate-y-0"
                        >
                          {applying === applyKey
                            ? "aplicando..."
                            : `aplicar ${pb.subs.length > 1 ? sub.sub_label : "este playbook"}`}
                        </button>
                        <p className="text-center text-[10px] text-[color:var(--fg-muted)]">
                          criado em modo simulado — nenhum trade real até você ativar
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* V3 — transparência da simulação (aguardando dados que você vai colar) */}
      <section className="rounded-[14px] border border-[color:var(--accent-gold)]/30 bg-[color:var(--card)] p-5 space-y-4">
        <div>
          <div className="caps text-[12px] text-[color:var(--accent-gold)]">o que a simulação mostrou</div>
          <p className="mt-1 text-[11px]" style={{ color: "#8A8F9E" }}>
            Monte Carlo · 400 cenários × 4 regimes × 1 ano · $200 por moeda.
          </p>
        </div>

        <div className="overflow-x-auto rounded-[8px] border border-[color:var(--hairline)]">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="border-b border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40">
                <Th>regime</Th>
                <Th>variante</Th>
                <Th right>ruína (% cenários)</Th>
                <Th right>roi mediano</Th>
                <Th right>drawdown máx.</Th>
              </tr>
            </thead>
            <tbody>
              {[
                ["bull",     "CoinTech2u original (10x, sem SL real)"],
                ["bull",     "Savini V2 (2x, SL absoluto)"],
                ["bull",     "Savini V3 (maker + filtros)"],
                ["bear",     "CoinTech2u original"],
                ["bear",     "Savini V2"],
                ["bear",     "Savini V3"],
                ["lateral",  "CoinTech2u original"],
                ["lateral",  "Savini V2"],
                ["lateral",  "Savini V3"],
                ["choque",   "CoinTech2u original"],
                ["choque",   "Savini V2"],
                ["choque",   "Savini V3"],
              ].map(([regime, variante], i) => (
                <tr key={i} className="border-b border-[color:var(--hairline)] last:border-0">
                  <Td><span className="caps text-[10px] text-[color:var(--fg-secondary)]">{regime}</span></Td>
                  <Td>{variante}</Td>
                  <Td right><span className="mono text-[color:var(--fg-muted)]">—</span></Td>
                  <Td right><span className="mono text-[color:var(--fg-muted)]">—</span></Td>
                  <Td right><span className="mono text-[color:var(--fg-muted)]">—</span></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-[color:var(--fg-muted)]">
          Cole aqui os números da sua simulação — a estrutura está pronta.
        </p>

        <div className="space-y-2 border-t border-[color:var(--hairline)] pt-3 text-[11px] text-[color:var(--fg-secondary)]">
          <p>
            <span className="caps text-[10px] text-[color:var(--accent-gold)] mr-1.5">1.</span>
            A configuração original CoinTech2u (10x, sem stop real) terminou em ruína em
            <span className="mono text-[color:var(--foreground)]"> 99–100% </span>
            dos cenários de 1 ano — ganhando 98% dos ciclos.
          </p>
          <p>
            <span className="caps text-[10px] text-[color:var(--accent-gold)] mr-1.5">2.</span>
            Custos são o maior adversário: executar como
            <span className="mono text-[color:var(--foreground)]"> maker </span>
            corta 60% das taxas.
          </p>
          <p>
            <span className="caps text-[10px] text-[color:var(--accent-gold)] mr-1.5">3.</span>
            Simulação com preço sintético sem reversão à média — o pior caso para grids;
            o mercado real oscila mais. Não é previsão de lucro.
          </p>
        </div>
      </section>

      {/* Footnotes */}
      <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--card)]/40 p-4 space-y-2 text-[10px] text-[color:var(--fg-muted)]">
        <p>
          Valores derivados das tabelas públicas da comunidade CoinTech2u ("Millionaire Strategy"),
          adaptados: alavancagem reduzida de 10-20x para 2-3x e stop loss proporcional à grade.
          Você pode editar tudo após aplicar.
        </p>
        <p>
          Nenhum playbook garante lucro. Eles garantem apenas que o orçamento fecha e que a perda
          máxima é conhecida.
        </p>
        <p>Todo playbook aplicado nasce em <span className="caps">dry run</span>.</p>
      </div>
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`caps text-[9px] text-[color:var(--fg-muted)] px-2.5 py-2 ${right ? "text-right" : "text-left"}`}>
      {children}
    </th>
  );
}
function Td({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <td className={`px-2.5 py-2 text-[color:var(--foreground)] ${right ? "text-right" : "text-left"}`}>
      {children}
    </td>
  );
}
function Guard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[8px] border border-[color:var(--hairline)] px-2.5 py-2">
      <div className="caps text-[9px] text-[color:var(--fg-muted)]">{label}</div>
      <div className="mono mt-0.5 text-[11px] text-[color:var(--foreground)]">{value}</div>
    </div>
  );
}

// ================= Otimizador de banca =================
function OptimizerCard(props: {
  capital: number; setCapital: (n: number) => void;
  usdBrl: number; setUsdBrl: (n: number) => void;
  hedge: boolean; setHedge: (b: boolean) => void;
  perfil: Perfil; setPerfil: (p: Perfil) => void;
  otim: Otimizado;
  ruler: ReturnType<typeof rulerScale>;
  matchKey: string | null;
  onAplicar: () => void;
  applying: boolean;
}) {
  const { capital, setCapital, usdBrl, setUsdBrl, hedge, setHedge, perfil, setPerfil, otim, ruler, matchKey, onAplicar, applying } = props;
  const badge =
    otim.status === "sub" ? { label: "sub-utilizado", color: "var(--info)" }
    : otim.status === "sobre" ? { label: "sobrecarregado", color: "var(--loss)" }
    : { label: "no ponto", color: "var(--accent-gold)" };

  return (
    <div className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles size={14} className="text-[color:var(--accent-gold)]" />
        <span className="caps text-[11px]">otimizador de banca</span>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-1">
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">sua banca (USD)</span>
          <div className="flex items-center rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 focus-within:border-[color:var(--accent-gold)]">
            <span className="mono text-[13px] text-[color:var(--fg-muted)]">$</span>
            <input
              type="number" min={0}
              value={capital === 0 ? "" : capital}
              onFocus={(e) => e.target.select()}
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
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">perfil</span>
          <select value={perfil} onChange={(e) => setPerfil(e.target.value as Perfil)}
            className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 text-sm outline-none">
            <option value="conservador">conservador (6 camadas · TP 1,5%)</option>
            <option value="moderado">moderado (7 camadas · TP 1,3%)</option>
          </select>
        </label>

        <label className="grid gap-1">
          <span className="caps text-[10px] text-[color:var(--fg-secondary)]">hedge mode</span>
          <button onClick={() => setHedge(!hedge)}
            className={`flex items-center justify-between rounded-[8px] border px-3 py-2.5 text-sm ${hedge ? "border-[color:var(--accent-gold)] text-[color:var(--accent-gold)]" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"}`}>
            <span>{hedge ? "long + short" : "só long"}</span>
            <span className={`relative h-4 w-8 rounded-full ${hedge ? "bg-[color:var(--accent-gold)]" : "bg-[color:var(--surface-muted)]"}`}>
              <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-[color:var(--background)] transition-all ${hedge ? "left-[18px]" : "left-0.5"}`} />
            </span>
          </button>
          <span className="text-[10px] text-[color:var(--fg-muted)]">Hedge dobra o orçamento de pior caso.</span>
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-3 border-t border-[color:var(--hairline)] pt-4">
        <BigStat
          label={<>moedas recomendadas <InfoTip text="Mais moedas = mais ciclos e mais lucro em mercado normal — não mais proteção. Criptos caem juntas em crash: a diversificação aqui multiplica a frequência, não divide o risco. Quem divide o risco são os guards e o freio de correlação." /></>}
          value={otim.n_moedas.toString()}
          hint={otim.moedas.map((s) => s.replace("USDT", "")).join(" · ")}
        />
        <BigStat
          label={<>comprometimento no pior caso</>}
          value={`$${otim.pior_caso_usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
          hint={`de $${capital.toLocaleString("en-US")} · ${otim.comprometimento_pct.toFixed(0)}%`}
        >
          <div className="mt-2 h-1.5 rounded-full bg-[color:var(--surface-muted)] overflow-hidden">
            <div className="h-full rounded-full" style={{
              width: `${Math.min(100, otim.comprometimento_pct)}%`,
              background: otim.status === "sobre" ? "var(--loss)" : "var(--accent-gold)",
            }} />
          </div>
        </BigStat>
        <BigStat
          label={<>ciclos estimados/mês <InfoTip text="Cada moeda gira ~2 ciclos/dia em volatilidade normal (60/mês). Meses de tendência forte ou crash fogem dessa conta." /></>}
          value={`~${otim.ciclos_mes_est.toLocaleString("en-US")}`}
          hint={`${otim.n_moedas} moedas × ~60 ciclos`}
        />
      </div>

      <div className="flex items-start gap-2 text-[11px]">
        <span className="rounded-sm border px-2 py-0.5 caps text-[10px]" style={{ borderColor: badge.color, color: badge.color }}>{badge.label}</span>
        <span className="text-[color:var(--fg-secondary)]">
          {otim.status === "sub" && `Sua banca comporta mais moedas — mais ciclos com o mesmo risco relativo.`}
          {otim.status === "sobre" && `Configuração acima do recomendado: num crash, camadas finais podem falhar por falta de saldo.`}
          {otim.status === "ok" && `Orçamento fecha com folga. 30% da banca fica livre como margem de manobra.`}
        </span>
      </div>

      <div className="border-t border-[color:var(--hairline)] pt-4">
        <div className="caps text-[10px] text-[color:var(--fg-secondary)] mb-2">régua de escala · mesma configuração em bancas diferentes</div>
        <div className="overflow-x-auto rounded-[8px] border border-[color:var(--hairline)]">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="border-b border-[color:var(--hairline)] bg-[color:var(--surface-muted)]/40">
                <Th>banca</Th><Th right>moedas</Th><Th right>1ª ordem</Th><Th right>lucro/mês est.</Th>
              </tr>
            </thead>
            <tbody>
              {ruler.map((r) => (
                <tr key={r.banca} className="border-b border-[color:var(--hairline)] last:border-0">
                  <Td><span className="mono">${r.banca.toLocaleString("en-US")}</span></Td>
                  <Td right><span className="mono">{r.n_moedas}</span></Td>
                  <Td right><span className="mono">${r.first_order.toFixed(0)}</span></Td>
                  <Td right>
                    <span className="mono">${r.lucro_min.toFixed(0)}–${r.lucro_max.toFixed(0)}</span>
                    <span className="mono text-[color:var(--fg-muted)]"> ({r.lucro_min_pct}–{r.lucro_max_pct}%)</span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-[color:var(--fg-secondary)]">
          O motor rende em porcentagem. Os dólares escalam com a banca — não com pressa.
        </p>
      </div>

      <button
        disabled={applying || capital <= 0}
        onClick={onAplicar}
        className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px disabled:opacity-50 disabled:hover:translate-y-0"
      >
        {applying ? "aplicando..." : "aplicar configuração otimizada"}
      </button>
      {matchKey && (
        <p className="text-[10px] text-[color:var(--fg-muted)] text-center">
          Também há um playbook curado para essa faixa: <span className="text-[color:var(--accent-gold)]">playbook {matchKey}</span>, abaixo.
        </p>
      )}
    </div>
  );
}

function BigStat({ label, value, hint, children }: { label: React.ReactNode; value: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--background)] p-3">
      <div className="caps text-[9px] text-[color:var(--fg-secondary)] flex items-center">{label}</div>
      <div className="mono mt-1 text-[22px] font-medium leading-none text-[color:var(--foreground)]">{value}</div>
      {hint && <div className="mt-1 text-[10px] text-[color:var(--fg-muted)]">{hint}</div>}
      {children}
    </div>
  );
}

// ================= Anatomia do lucro =================
function AnatomiaCard(props: { open: boolean; onToggle: () => void; first: number; n_moedas: number; banca: number; hedge: boolean; perfil: Perfil }) {
  const a = useMemo(
    () => anatomiaLucro(props.first, props.perfil, props.n_moedas, props.banca, props.hedge),
    [props.first, props.perfil, props.n_moedas, props.banca, props.hedge],
  );
  return (
    <div className="rounded-[10px] border border-[color:var(--hairline)] bg-[color:var(--background)]">
      <button onClick={props.onToggle} className="flex w-full items-center justify-between px-3 py-2 text-left">
        <div className="flex items-center gap-2 text-[11px]">
          <Info size={12} className="text-[color:var(--fg-muted)]" />
          <span className="caps text-[10px]">anatomia do lucro</span>
          <span className="text-[color:var(--fg-muted)]">de onde sai cada dólar</span>
        </div>
        {props.open ? <ChevronUp size={14} className="text-[color:var(--fg-muted)]" /> : <ChevronDown size={14} className="text-[color:var(--fg-muted)]" />}
      </button>
      {props.open && (
        <div className="border-t border-[color:var(--hairline)] px-3 py-3 space-y-3">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-[color:var(--fg-muted)]">
                <Th>final</Th><Th right>freq. típica</Th><Th right>com sua config</Th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-[color:var(--hairline)]">
                <Td>TP direto</Td>
                <Td right><span className="mono text-[color:var(--fg-muted)]">~70%</span></Td>
                <Td right><span className="mono text-emerald-400">+${a.tp_direto_usd.toFixed(2)}</span></Td>
              </tr>
              <tr className="border-t border-[color:var(--hairline)]">
                <Td>TP após camadas</Td>
                <Td right><span className="mono text-[color:var(--fg-muted)]">~28%</span></Td>
                <Td right><span className="mono text-emerald-400">+${a.tp_camadas_min.toFixed(2)}…${a.tp_camadas_max.toFixed(2)}</span></Td>
              </tr>
              <tr className="border-t border-[color:var(--hairline)]">
                <Td>Stop</Td>
                <Td right><span className="mono text-[color:var(--fg-muted)]">~2%</span></Td>
                <Td right><span className="mono text-[color:var(--loss)]">−${a.stop_usd.toFixed(2)}</span></Td>
              </tr>
            </tbody>
          </table>
          <div className="rounded-[8px] border border-[color:var(--hairline)] bg-[color:var(--card)] p-3 text-[11px] leading-relaxed">
            <span className="mono">~{a.ciclos_mes.toFixed(0)}</span> ciclos/mês →
            <span className="mono text-emerald-400"> {a.n_win.toFixed(0)} </span>
            no lucro (<span className="mono">+${a.lucro_bruto.toFixed(0)}</span>) −
            <span className="mono text-[color:var(--loss)]"> {a.n_stop.toFixed(0)} </span>
            stops (<span className="mono">−${a.perda_bruta.toFixed(0)}</span>) −
            taxas (<span className="mono">−${a.taxas.toFixed(0)}</span>) =
            <span className="mono text-[color:var(--accent-gold)]"> ~+${a.resultado.toFixed(0)}/mês</span>
            <span className="text-[color:var(--fg-muted)]"> ({a.resultado_pct_banca.toFixed(1)}% da banca)</span>
          </div>
          <p className="text-[10px] text-[color:var(--fg-muted)]">
            Estimativa para mercado de oscilação normal. Meses de tendência forte ou crash fogem dessa conta — os guards existem para esses.
          </p>
        </div>
      )}
    </div>
  );
}

