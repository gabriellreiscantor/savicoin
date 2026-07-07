import { createFileRoute } from "@tanstack/react-router";
import { GLOSSARY } from "@/lib/glossary";

export const Route = createFileRoute("/_authenticated/ajuda")({
  ssr: false,
  component: AjudaPage,
  head: () => ({ meta: [{ title: "Glossário — Savini DCA Cloud" }] }),
});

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
