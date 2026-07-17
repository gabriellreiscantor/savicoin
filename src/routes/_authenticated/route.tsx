import { createFileRoute, Outlet, redirect, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { LayoutDashboard, Plus, LogOut, HelpCircle, BookMarked, KeyRound, Radar, Trophy, FileBarChart2, AlertTriangle, MoreHorizontal, X, Skull, BookOpen } from "lucide-react";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    return { user: data.user };
  },
  component: AuthedLayout,
});

// Itens primários da nav — sempre visíveis, na ordem exigida pelo usuário:
// Novo vem primeiro (ação principal), depois Dashboard, Ao Vivo, Incidentes.
// O resto entra no "Mais" pra não estourar a largura no mobile.
const PRIMARY_ITEMS = [
  { to: "/new", icon: Plus, label: "novo" },
  { to: "/dashboard", icon: LayoutDashboard, label: "dashboard" },
  { to: "/ao-vivo", icon: Radar, label: "ao vivo" },
  { to: "/incidentes", icon: AlertTriangle, label: "incidentes" },
] as const;

const MORE_ITEMS = [
  { to: "/backtest", icon: Skull, label: "backtest" },
  { to: "/comparativo", icon: Trophy, label: "comparar" },
  { to: "/relatorios", icon: FileBarChart2, label: "relatórios" },
  { to: "/estrategias", icon: BookMarked, label: "estratégias" },
  { to: "/guia-estrategias", icon: BookOpen, label: "guia" },
  { to: "/credenciais", icon: KeyRound, label: "chaves" },
  { to: "/ajuda", icon: HelpCircle, label: "ajuda" },
] as const;

function AuthedLayout() {
  const router = useRouter();
  const [moreOpen, setMoreOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  async function signOut() {
    await supabase.auth.signOut();
    router.navigate({ to: "/auth", replace: true });
  }

  // Fecha o "Mais" ao clicar fora ou apertar Esc.
  useEffect(() => {
    if (!moreOpen) return;
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setMoreOpen(false); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  return (
    <div className="min-h-screen pb-20">
      <header className="sticky top-0 z-20 border-b border-[color:var(--border)] bg-[color:var(--background)]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <Link to="/dashboard" className="flex items-center">
            <span
              className="font-display font-semibold text-[color:var(--accent-gold)] leading-none text-[clamp(1.35rem,5vw,1.75rem)]"
              style={{ letterSpacing: "0.02em" }}
            >
              SaviCoin
            </span>
          </Link>
          <button onClick={signOut} className="flex items-center gap-1.5 text-xs text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]">
            <LogOut size={13} /> Sair
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-5">
        <Outlet />
      </main>

      {/* Backdrop do sheet "Mais" — só aparece quando aberto. Clique fora fecha. */}
      {moreOpen && (
        <button
          aria-label="fechar menu"
          onClick={() => setMoreOpen(false)}
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-sm"
        />
      )}

      {/* Sheet "Mais" — sobe de baixo, ancorado acima da nav. Grid pra funcionar em qualquer largura. */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-hidden={!moreOpen}
        className={`fixed bottom-0 left-0 right-0 z-40 border-t border-[color:var(--border)] bg-[color:var(--card)] shadow-2xl transition-transform duration-200 ${moreOpen ? "translate-y-0" : "translate-y-full"}`}
      >
        <div className="mx-auto max-w-4xl px-4 pb-6 pt-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="caps text-[11px] text-[color:var(--fg-secondary)]">mais</span>
            <button
              onClick={() => setMoreOpen(false)}
              className="flex items-center gap-1 text-[11px] text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
              aria-label="fechar"
            >
              <X size={14} />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {MORE_ITEMS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMoreOpen(false)}
                className="flex flex-col items-center gap-1.5 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--background)] px-2 py-3 text-[color:var(--fg-secondary)] transition hover:border-[color:var(--accent-gold)]/40 hover:text-[color:var(--foreground)] [&.active]:border-[color:var(--accent-gold)]/60 [&.active]:text-[color:var(--accent-gold)]"
                activeProps={{ className: "active" }}
              >
                <item.icon size={18} />
                <span className="caps text-[10px] leading-none">{item.label}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Nav inferior — 5 slots fixos (4 primários + Mais). Cabe em qualquer largura de mobile. */}
      <nav className="fixed bottom-0 left-0 right-0 z-20 border-t border-[color:var(--border)] bg-[color:var(--card)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl">
          {PRIMARY_ITEMS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMoreOpen(false)}
              className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
              activeProps={{ className: "active" }}
            >
              <item.icon size={19} />
              <span className="caps text-[10px]">{item.label}</span>
            </Link>
          ))}
          <button
            onClick={() => setMoreOpen((v) => !v)}
            className={`group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] transition ${moreOpen ? "text-[color:var(--accent-gold)]" : "text-[color:var(--fg-secondary)]"}`}
            aria-expanded={moreOpen}
            aria-label="mais opções"
          >
            <MoreHorizontal size={19} />
            <span className="caps text-[10px]">mais</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
