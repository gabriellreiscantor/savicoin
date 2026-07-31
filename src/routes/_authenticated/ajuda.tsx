import { createFileRoute } from "@tanstack/react-router";
import { GLOSSARY } from "@/lib/glossary";

export const Route = createFileRoute("/_authenticated/ajuda")({
  ssr: false,
  component: AjudaPage,
  head: () => ({ meta: [{ title: "Glossário — SaviCoin" }] }),
});

const CONFIG_OFICIAL: Array<[string, string]> = [
  ["estratégia", "ai"],
  ["alavancagem", "3x"],
  ["modo", "Moderado"],
  ["moedas", "XRP · DOGE · ADA (SOL fora)"],
  ["hedge", "não — Hyperliquid é netted"],
  ["max so", "5"],
  ["stop loss", "6%"],
  ["trailing dd", "15%"],
  ["equity guard", "70%"],
  ["perda máx./dia", "6,5%"],
  ["1ª ordem XRP", "mínimo $13"],
  ["xrp em testnet", "não existe — validar só em mainnet"],
  ["entrada em mainnet", "DOGE + ADA primeiro, XRP depois"],
];

const NOTAS_XRP = [
  "XRP na Hyperliquid tem szDecimals=0: a quantidade é arredondada para baixo em unidades inteiras. Com preço acima de ~$1,30 o corte fica agressivo e a ordem pode cair abaixo do mínimo de $10 da exchange. Por isso a primeira ordem de XRP é no mínimo $13.",
  "XRP não está listado no testnet da Hyperliquid. Não dá para validar XRP em testnet — a validação dele acontece direto em mainnet, com capital pequeno.",
  "Ordem de entrada em mainnet: sobe DOGE e ADA primeiro (existem nos dois ambientes e já foram validados em testnet), e só depois liga XRP.",
];


function AjudaPage() {
  const sorted = [...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term, "pt-BR"));
  return (
    <div className="space-y-5 pb-16">
      <header>
        <h1 className="caps text-[14px]">glossário</h1>
        <p className="mt-1.5 text-[12px]" style={{ color: "#8A8F9E" }}>
          Termos usados no app, em português simples. Todo tooltip dos cards linka para cá.
        </p>
      </header>

      <section className="rounded-[14px] border border-[color:var(--accent-gold)] bg-[color:var(--card)] p-5">
        <h2 className="caps text-[12px] text-[color:var(--accent-gold)]">config oficial do projeto</h2>
        <p className="mt-1.5 text-[12px] text-[color:var(--fg-secondary)]">
          Definida em 31/07/2026 após o duelo A/B. Vencedor: 3 moedas (XRP/DOGE/ADA), +3,2%.
          Todo portfólio novo de produção nasce com estes valores.
        </p>
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {CONFIG_OFICIAL.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 border-b border-[color:var(--border)] pb-1">
              <dt className="caps text-[10px] text-[color:var(--fg-secondary)]">{k}</dt>
              <dd className="text-[12px] text-[color:var(--foreground)]">{v}</dd>
            </div>
          ))}
        </dl>
        <ul className="mt-3 space-y-1.5 border-t border-[color:var(--border)] pt-3">
          {NOTAS_XRP.map((n) => (
            <li key={n} className="text-[12px] leading-relaxed text-[color:var(--fg-secondary)]">
              <span className="text-[color:var(--accent-gold)]">·</span> {n}
            </li>
          ))}
        </ul>
      </section>



      <nav className="flex flex-wrap gap-1.5 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] p-3">
        {sorted.map((g) => (
          <a key={g.slug} href={`#${g.slug}`}
            className="caps rounded-sm border border-[color:var(--border)] px-2 py-0.5 text-[10px] text-[color:var(--fg-secondary)] transition hover:border-[color:var(--accent-gold)] hover:text-[color:var(--accent-gold)]">
            {g.term}
          </a>
        ))}
      </nav>

      <div className="space-y-3">
        {sorted.map((g) => (
          <section key={g.slug} id={g.slug} className="scroll-mt-24 rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-5">
            <h2 className="caps text-[12px] text-[color:var(--foreground)]">{g.term}</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--fg-secondary)]">{g.long}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
