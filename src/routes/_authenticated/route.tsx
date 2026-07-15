import { createFileRoute, Outlet, redirect, Link, useRouter } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { LayoutDashboard, Plus, LogOut, HelpCircle, BookMarked, KeyRound, Radar, Trophy, FileBarChart2, AlertTriangle } from "lucide-react";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    return { user: data.user };
  },
  component: AuthedLayout,
});

function AuthedLayout() {
  const router = useRouter();
  async function signOut() {
    await supabase.auth.signOut();
    router.navigate({ to: "/auth", replace: true });
  }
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

      <nav className="fixed bottom-0 left-0 right-0 z-20 border-t border-[color:var(--border)] bg-[color:var(--card)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl">
          <Link
            to="/dashboard"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <LayoutDashboard size={19} />
            <span className="caps text-[10px]">dashboard</span>
          </Link>
          <Link
            to="/ao-vivo"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <Radar size={19} />
            <span className="caps text-[10px]">ao vivo</span>
          </Link>
          <Link
            to="/comparativo"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <Trophy size={19} />
            <span className="caps text-[10px]">comparar</span>
          </Link>
          <Link
            to="/relatorios"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <FileBarChart2 size={19} />
            <span className="caps text-[10px]">relatórios</span>
          </Link>
          <Link
            to="/incidentes"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <AlertTriangle size={19} />
            <span className="caps text-[10px]">incidentes</span>
          </Link>
          <Link
            to="/new"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <Plus size={19} />
            <span className="caps text-[10px]">novo</span>
          </Link>
          <Link
            to="/estrategias"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <BookMarked size={19} />
            <span className="caps text-[10px]">estratégias</span>
          </Link>
          <Link
            to="/credenciais"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <KeyRound size={19} />
            <span className="caps text-[10px]">chaves</span>
          </Link>
          <Link
            to="/ajuda"
            className="group flex flex-1 flex-col items-center gap-1 py-3 text-[10px] text-[color:var(--fg-secondary)] transition [&.active]:text-[color:var(--accent-gold)]"
            activeProps={{ className: "active" }}
          >
            <HelpCircle size={19} />
            <span className="caps text-[10px]">ajuda</span>
          </Link>
        </div>
      </nav>
    </div>
  );
}
