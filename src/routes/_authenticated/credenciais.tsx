import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { confirm } from "@/lib/confirm";
import { Trash2, KeyRound, ShieldAlert } from "lucide-react";

export const Route = createFileRoute("/_authenticated/credenciais")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Credenciais Bybit · SaviCoin" },
      { name: "description", content: "Gerencie chaves de API da Bybit por ambiente (testnet obrigatório para começar)." },
    ],
  }),
  component: CredsPage,
});

type Cred = { id: string; label: string; exchange: string; env: string; api_key_masked: string; created_at: string };

function CredsPage() {
  const [items, setItems] = useState<Cred[]>([]);
  const [label, setLabel] = useState("");
  const [exchange, setExchange] = useState<"bybit" | "bitget">("bitget");
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const { data, error } = await (supabase as any).rpc("list_my_credentials");
    if (error) { toast.error("Falha ao listar credenciais"); return; }
    setItems((data as Cred[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !key.trim() || !secret.trim()) return;
    if (exchange === "bitget" && !passphrase.trim()) {
      toast.error("Bitget exige passphrase (a mesma que você definiu ao criar a chave).");
      return;
    }
    setSaving(true);
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) { setSaving(false); return; }
    const payload: Record<string, unknown> = {
      user_id: u.user.id,
      label: label.trim(),
      exchange,
      env: "testnet", // Fase 2A · testnet/demo obrigatório para novas credenciais.
      api_key: key.trim(),
      api_secret: secret.trim(),
    };
    if (exchange === "bitget") payload.api_passphrase = passphrase.trim();
    const { error } = await (supabase as any).from("exchange_credentials").insert(payload);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Credencial salva. Chave, segredo e passphrase ficam guardados e nunca voltam para o navegador.");
    setLabel(""); setKey(""); setSecret(""); setPassphrase("");
    load();
  }

  async function remove(id: string) {
    if (!(await confirm({
      title: "Remover essa credencial?",
      description: "Se houver portfólios com posições REAIS abertas na Bybit, o app vai tentar fechá-las agora (best-effort) antes de apagar.",
      confirmText: "Remover",
      tone: "danger",
    }))) return;

    // V4 · A5 — best-effort: fecha posições nativas ANTES de deletar a credencial.
    try {
      const { data: ports } = await (supabase as any)
        .from("portfolios")
        .select("id, execucao_modo, credential_id")
        .eq("credential_id", id)
        .neq("execucao_modo", "dry_run");
      const impacted = (ports ?? []) as { id: string }[];
      for (const p of impacted) {
        const { error } = await (supabase as any).functions.invoke("close-all", { body: { portfolio_id: p.id } });
        if (error) toast.error(`Falha ao fechar portfolio ${p.id.slice(0, 8)}: ${error.message}`);
      }
      if (impacted.length) toast.info(`Fechado ${impacted.length} portfólio(s) native antes de remover.`);
    } catch (e: any) {
      toast.error(`Pré-fechamento falhou: ${e.message ?? e}. Verifique posições abertas na Bybit manualmente.`);
    }

    const { error } = await (supabase as any).from("exchange_credentials").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    toast.success("Credencial removida");
    load();
  }

  return (
    <div className="space-y-5 pb-10">
      <header>
        <h1 className="font-display text-[22px] leading-tight">Credenciais de Exchange</h1>
        <p className="mt-1 text-[13px] text-[color:var(--fg-secondary)]">
          Ligue o app à sua conta (Bitget ou Bybit) para o motor mandar ordens reais. Toda credencial nova começa em <b>testnet/demo</b>
          (dinheiro fake). O botão de promover para mainnet aparece na página do portfólio, com confirmação.
        </p>
      </header>

      <section className="rounded-[14px] border border-[#1C2230] bg-[#0E1219] p-4">
        <div className="mb-2 flex items-center gap-2 text-[13px]"><ShieldAlert size={15} className="text-[color:var(--accent-gold)]" /> Como criar chaves seguras</div>
        {exchange === "bitget" ? (
          <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[color:var(--fg-secondary)]">
            <li>Na Bitget, ative <b>Demo Trading</b> no perfil e abra <b>API Management</b> dentro do modo demo.</li>
            <li>Crie chave <b>System-generated</b>, permissão <b>Futures (Read + Trade)</b>. NUNCA marque <i>Withdraw</i>.</li>
            <li>Defina uma <b>passphrase</b> forte (você inventa, a Bitget não gera). Anote — ela não aparece de novo.</li>
            <li>Restrinja por IP se possível. Copie chave, segredo e passphrase e cole abaixo.</li>
          </ol>
        ) : (
          <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[color:var(--fg-secondary)]">
            <li>Acesse <b>testnet.bybit.com</b>, entre com sua conta e abra <b>API Management</b>.</li>
            <li>Crie chave <b>System-generated</b>, com permissão <b>Contract · Orders + Positions</b>. NUNCA marque <i>Withdraw</i>.</li>
            <li>Restrinja por IP se possível. Copie chave e segredo (o segredo só aparece uma vez).</li>
            <li>Cole abaixo. O segredo é gravado no banco e nunca é devolvido para o navegador.</li>
          </ol>
        )}
      </section>

      <form onSubmit={save} className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px]"><KeyRound size={15} /> Nova credencial (testnet/demo)</div>
        <div className="grid gap-3">
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Exchange</span>
            <select value={exchange} onChange={(e) => setExchange(e.target.value as "bybit" | "bitget")}
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[13px]">
              <option value="bitget">Bitget (futuros USDT-M) — recomendado</option>
              <option value="bybit">Bybit (legado, dormente)</option>
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Apelido</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={exchange === "bitget" ? "Ex: Bitget Demo Principal" : "Ex: Bybit Testnet Principal"}
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[13px]" />
            <span className="text-[11px] text-[#8A8F9E]">Só serve para você reconhecer.</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">API key</span>
            <input value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off"
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">API secret</span>
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password"
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
            <span className="text-[11px] text-[#8A8F9E]">Depois de salvar, nem você consegue ler pelo app. Guarde num gerenciador de senhas.</span>
          </label>
          {exchange === "bitget" && (
            <label className="grid gap-1">
              <span className="text-[11px] text-[color:var(--fg-secondary)]">API passphrase</span>
              <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="new-password"
                className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
              <span className="text-[11px] text-[#8A8F9E]">Frase que você definiu ao criar a chave na Bitget. Sem ela, todas as chamadas assinadas falham.</span>
            </label>
          )}
          <button disabled={saving} className="rounded-[8px] bg-[color:var(--accent-gold)] px-4 py-2 text-[13px] font-medium text-black disabled:opacity-60">
            {saving ? "Salvando…" : "Salvar credencial"}
          </button>
        </div>
      </form>

      <section>
        <div className="mb-2 caps text-[11px] text-[color:var(--fg-secondary)]">Credenciais salvas</div>
        {items.length === 0 && (
          <div className="rounded-[14px] border border-dashed border-[color:var(--border)] p-4 text-center text-[12px] text-[color:var(--fg-secondary)]">
            Nenhuma credencial ainda. Crie uma acima para começar a testar em testnet.
          </div>
        )}
        <div className="grid gap-2">
          {items.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-[12px] border border-[color:var(--border)] bg-[color:var(--card)] p-3">
              <div>
                <div className="text-[13px] font-medium">{c.label}</div>
                <div className="text-[11px] text-[color:var(--fg-secondary)]">
                  {c.exchange} · <span className={c.env === "testnet" ? "text-emerald-400" : "text-amber-400"}>{c.env}</span>
                  {" · "}<span className="font-mono">{c.api_key_masked}</span>
                </div>
              </div>
              <button onClick={() => remove(c.id)} className="rounded-[8px] border border-[color:var(--border)] p-2 text-[color:var(--fg-secondary)] hover:text-red-400">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
