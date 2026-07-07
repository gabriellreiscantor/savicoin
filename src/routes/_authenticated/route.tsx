import { createFileRoute, Outlet, redirect, Link, useRouter } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { LayoutDashboard, Plus, LogOut } from "lucide-react";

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
      <header className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link to="/dashboard" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/15 text-primary font-bold">S</span>
            <span className="text-sm font-semibold">Savini DCA</span>
          </Link>
          <button onClick={signOut} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1">
            <LogOut size={14} /> Sair
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        <Outlet />
      </main>

      <nav className="fixed bottom-0 left-0 right-0 z-20 border-t border-border bg-card">
        <div className="mx-auto flex max-w-3xl">
          <Link
            to="/dashboard"
            className="flex flex-1 flex-col items-center gap-1 py-3 text-xs text-muted-foreground [&.active]:text-primary"
            activeProps={{ className: "active" }}
          >
            <LayoutDashboard size={20} />
            Dashboard
          </Link>
          <Link
            to="/new"
            className="flex flex-1 flex-col items-center gap-1 py-3 text-xs text-muted-foreground [&.active]:text-primary"
            activeProps={{ className: "active" }}
          >
            <Plus size={20} />
            Novo
          </Link>
        </div>
      </nav>
    </div>
  );
}
