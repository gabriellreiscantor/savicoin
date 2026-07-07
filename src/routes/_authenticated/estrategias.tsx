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
