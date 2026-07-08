// Glossário + componentes de explicação (InfoTip, Helper) usados no app inteiro.
import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { Link } from "@tanstack/react-router";

export type GlossaryEntry = {
  term: string;
  slug: string;
  short: string;   // 1 frase — usada em tooltips
  long: string;    // 2-3 frases — página /ajuda
};

export const GLOSSARY: GlossaryEntry[] = [
  { term: "Alavancagem", slug: "alavancagem",
    short: "Multiplica o tamanho da posição em relação à margem. Aumenta lucro e risco de liquidação.",
    long: "Alavancagem é o multiplicador que a exchange aplica sobre sua margem para abrir posições maiores. Em 5x, cada $1 controla $5 em mercado — o P&L é multiplicado, e o preço para ser liquidado fica muito mais próximo do seu preço médio." },
  { term: "Camada (safety order)", slug: "camada",
    short: "Reforço automático de compra/venda quando o preço anda contra o ciclo.",
    long: "A cada camada, o robô adiciona uma ordem maior para melhorar o preço médio. É como comprar mais barato quando o preço caiu, para o ciclo fechar no lucro em uma recuperação menor. Cada modo tem um limite máximo de camadas." },
  { term: "Ciclo", slug: "ciclo",
    short: "Da 1ª ordem até o TP ou o SL. É a unidade de vida do robô.",
    long: "Um ciclo começa quando o robô abre a 1ª ordem em uma moeda e termina quando o preço bate o take-profit (lucro) ou o stop-loss (corte). Ao fechar, o robô reinicia e espera o próximo ponto de entrada." },
  { term: "Preço médio", slug: "preco-medio",
    short: "Média ponderada de todas as camadas abertas no ciclo.",
    long: "Cada camada muda o preço médio da posição. Quando o preço de mercado volta a cruzar o preço médio + a % de TP, o ciclo fecha no lucro." },
  { term: "Take profit (TP)", slug: "tp",
    short: "Preço-alvo onde o ciclo fecha automaticamente no lucro.",
    long: "TP é a distância em % acima (long) ou abaixo (short) do preço médio onde o robô fecha o ciclo. Ciclos mais agressivos usam TPs menores e batem com mais frequência." },
  { term: "Stop loss (SL)", slug: "sl",
    short: "Corte de perda: fecha o ciclo se o prejuízo passar de um limite.",
    long: "Pode ser em % de queda do preço médio ou em USDT absoluto. Serve para não deixar um único ciclo consumir capital além do que você aceita perder." },
  { term: "Equity", slug: "equity",
    short: "Valor total do portfólio: saldo + P&L flutuante das posições abertas.",
    long: "Quando o equity cai perto do Cut Loss, o Equity Guard pode fechar tudo. Quando sobe até a Meta, o Profit Guard transfere o excedente para sua Funding wallet." },
  { term: "P&L flutuante vs realizado", slug: "pnl",
    short: "Flutuante = de posições abertas; realizado = de ciclos já fechados.",
    long: "P&L flutuante muda a cada tick do preço e só vira dinheiro no fechamento do ciclo. Realizado é o que já está travado no seu saldo." },
  { term: "Hedge mode", slug: "hedge",
    short: "Long e short abertos ao mesmo tempo na mesma moeda.",
    long: "Cada lado tem grade independente. Lucra dos dois lados na lateralização, mas dobra o orçamento de pior caso. Exige capital suficiente para as duas grades simultâneas." },
  { term: "Dry run", slug: "dry-run",
    short: "Modo simulado com preços reais e zero dinheiro real.",
    long: "O robô executa toda a lógica normalmente, mas nada é enviado à exchange. Ideal para validar configuração por 2-4 semanas antes de virar Live." },
  { term: "Testnet", slug: "testnet",
    short: "Ambiente da Bybit com dinheiro fake e preços simulados.",
    long: "Diferente do Dry Run: aqui as ordens são enviadas, mas ao servidor de testes da exchange. Bom para testar integração real (chaves de API, permissões)." },
  { term: "Margem isolada", slug: "margem-isolada",
    short: "Perda de uma posição fica confinada à margem daquela posição.",
    long: "O oposto de margem cruzada, onde uma posição pode consumir o saldo inteiro da conta. Recomendado com este robô." },
  { term: "Equity Guard (Cut Loss)", slug: "equity-guard",
    short: "Fecha tudo e para o robô se o equity cair até o valor definido.",
    long: "É a última linha de defesa: sua perda máxima absoluta no portfólio. Depois do disparo o robô fica parado até você retomar." },
  { term: "Profit Guard (Meta)", slug: "profit-guard",
    short: "Transfere o lucro para a Funding wallet ao bater a meta.",
    long: "Ao atingir o equity-alvo, o excedente é movido para uma carteira que o robô não usa. Trava o ganho fora do alcance dele." },
  { term: "Surge Protection", slug: "surge",
    short: "Segura camadas quando o mercado se move rápido demais.",
    long: "Se o preço dispara em pouco tempo, o robô pausa novas camadas para não empilhar risco em cima de um movimento anormal (notícias, liquidações em cadeia)." },
  { term: "Circuit breaker", slug: "circuit-breaker",
    short: "Pausa de 24h quando as perdas do dia passam do limite.",
    long: "Evita dias em que a estratégia sangra em cascata. Ao bater a Perda Máxima do Dia, o robô para de operar novos ciclos por 24 horas." },
  { term: "Coin set", slug: "coin-set",
    short: "Conjunto pré-definido de moedas para operar juntas.",
    long: "Cada set tem um perfil de risco e um capital sugerido diferente. Você também pode montar um Custom escolhendo moeda por moeda." },
  { term: "First / Next order", slug: "first-next",
    short: "First = 1ª ordem do ciclo; Next = próximas camadas.",
    long: "Toggle First OFF impede o robô de abrir novos ciclos naquela moeda. Toggle Next OFF impede novas camadas no ciclo atual, mas mantém TP e SL." },
  { term: "Funding wallet", slug: "funding",
    short: "Carteira da Bybit separada do robô, usada para depósitos e transferências.",
    long: "O robô opera na carteira Unified/Derivatives. Quando o Profit Guard dispara, o lucro é enviado para a Funding wallet, fora do alcance da estratégia." },
  { term: "DCA (Dollar Cost Averaging)", slug: "dca",
    short: "Comprar em várias parcelas para melhorar o preço médio.",
    long: "É a base do robô: em vez de uma única entrada, o capital é dividido em camadas que entram conforme o preço se move contra o ciclo." },
];

export const GLOSSARY_BY_SLUG = Object.fromEntries(GLOSSARY.map((g) => [g.slug, g]));

// -------- InfoTip --------
export function InfoTip({ slug, text, side = "top" }: { slug?: string; text?: string; side?: "top" | "bottom" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const entry = slug ? GLOSSARY_BY_SLUG[slug] : undefined;
  const body = text ?? entry?.short ?? "";
  if (!body) return null;

  return (
    <span ref={ref} className="relative inline-flex items-center align-middle">
      <span role="button" tabIndex={0}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); } }}
        className="ml-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full text-[color:var(--fg-muted)] transition hover:text-[color:var(--accent-gold)] cursor-pointer"
        aria-label="Explicação">
        <Info size={13} />
      </span>
      {open && (
        <span className={`absolute left-1/2 z-40 w-64 -translate-x-1/2 rounded-[8px] border border-[color:var(--border-strong)] bg-[#0E1219] p-3 text-[11px] leading-snug text-[color:var(--fg-secondary)] shadow-xl ${side === "top" ? "bottom-full mb-2" : "top-full mt-2"}`}
          onClick={(e) => e.stopPropagation()}>
          <span className="block text-[color:var(--foreground)]">{body}</span>
          {entry && (
            <Link to="/ajuda" hash={entry.slug} className="mt-2 block text-[10px] text-[color:var(--accent-gold)] hover:underline">
              ver glossário →
            </Link>
          )}
        </span>
      )}
    </span>
  );
}

// -------- HelperText --------
export function Helper({ children }: { children: React.ReactNode }) {
  return <p className="mt-1.5 text-[12px] leading-snug" style={{ color: "#8A8F9E" }}>{children}</p>;
}
