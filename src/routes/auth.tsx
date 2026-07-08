import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Eye, EyeOff } from "lucide-react";

export const Route = createFileRoute("/auth")({
  ssr: false,
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  // App PESSOAL — signup fechado (bloqueado no Supabase + trigger allowlist no auth.users).
  // A UI só oferece login.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/dashboard" });
    });
  }, [navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email, password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        toast.success("Conta criada. Você já está logado.");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
      navigate({ to: "/dashboard" });
    } catch (err: any) {
      toast.error(err.message ?? "Falha na autenticação");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
      {/* grid decorativo */}
      <div className="pointer-events-none absolute inset-0 bg-grid" />

      {/* sparkline ambiente */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 1000 600">
        <path
          d="M0,420 L120,380 L200,410 L280,340 L360,360 L440,300 L520,320 L600,250 L680,270 L760,210 L840,240 L920,180 L1000,200"
          fill="none" stroke="var(--accent-gold)" strokeWidth="1" strokeLinecap="round"
          className="draw-line" style={{ ["--dash-len" as any]: 3000, opacity: 0.15 }}
        />
      </svg>

      <div className="relative w-full max-w-[400px]">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 rotate-45 items-center justify-center border border-[color:var(--accent-gold)]">
            <span className="-rotate-45 font-display text-2xl font-semibold text-[color:var(--accent-gold)]">S</span>
          </div>
          <h1 className="caps text-lg" style={{ letterSpacing: "0.15em" }}>Savini DCA</h1>
          <p className="mt-2 text-[13px] text-[color:var(--fg-secondary)]">Motor de trading autônomo · 24/7</p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-6">
          <div>
            <label className="caps text-[10px] text-[color:var(--fg-secondary)]">e-mail</label>
            <input
              type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 text-sm outline-none transition focus:border-[color:var(--accent-gold)]"
            />
          </div>
          <div>
            <label className="caps text-[10px] text-[color:var(--fg-secondary)]">senha</label>
            <div className="relative mt-1.5">
              <input
                type={showPassword ? "text" : "password"} required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)}
                className="mono w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2.5 pr-10 text-sm outline-none transition focus:border-[color:var(--accent-gold)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-[color:var(--fg-muted)] hover:text-[color:var(--foreground)]"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <button
            type="submit" disabled={loading}
            className="w-full rounded-[10px] bg-[color:var(--accent-gold)] py-3 font-display text-sm font-medium text-[color:var(--gold-ink)] transition hover:bg-[color:var(--accent-gold-hover)] hover:-translate-y-px active:translate-y-0 disabled:opacity-50 disabled:hover:translate-y-0"
          >
            {loading ? "Aguarde..." : mode === "login" ? "Entrar" : "Criar conta"}
          </button>
          <button
            type="button"
            onClick={() => setMode(mode === "login" ? "signup" : "login")}
            className="w-full py-1 text-xs text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)]"
          >
            {mode === "login" ? "Não tem conta? Criar" : "Já tem conta? Entrar"}
          </button>
        </form>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center">
          {["motor 24/7", "seus fundos na sua exchange", "stop loss real"].map((t, i) => (
            <span key={t} className="caps text-[10px] text-[color:var(--fg-muted)]">
              {i > 0 && <span className="mr-3 text-[color:var(--fg-muted)]">·</span>}
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
