import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { confirm } from "@/lib/confirm";
import { Trash2, KeyRound, ShieldAlert, Repeat2, RefreshCw } from "lucide-react";
import { callEdge } from "@/lib/edge";

export const Route = createFileRoute("/_authenticated/credenciais")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Credenciais dYdX · SaviCoin" },
      { name: "description", content: "Gerencie API Trading Keys da dYdX v4 por ambiente (testnet obrigatório para começar)." },
    ],
  }),
  component: CredsPage,
});

type Cred = { id: string; label: string; exchange: string; env: string; api_key_masked: string; dydx_address_masked: string | null; created_at: string };
type Port = { id: string; nome: string; execucao_modo: string; credential_id: string | null };

function CredsPage() {
  const [items, setItems] = useState<Cred[]>([]);
  const [ports, setPorts] = useState<Port[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [targetCred, setTargetCred] = useState<string>("");
  const [applying, setApplying] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [label, setLabel] = useState("");
  const [env, setEnv] = useState<"testnet" | "mainnet">("testnet");
  const [address, setAddress] = useState("");
  const [privKey, setPrivKey] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const { data, error } = await (supabase as any).rpc("list_my_credentials");
    if (error) { toast.error("Falha ao listar credenciais"); return; }
    setItems((data as Cred[]) ?? []);
    const { data: pdata } = await (supabase as any)
      .from("portfolios")
      .select("id, nome, execucao_modo, credential_id")
      .order("nome", { ascending: true });
    setPorts((pdata as Port[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function applyCredTo(ids: string[]) {
    if (!targetCred) { toast.error("Escolha a credencial de destino."); return; }
    if (ids.length === 0) { toast.error("Nenhum portfólio selecionado."); return; }
    const cred = items.find((c) => c.id === targetCred);
    if (!cred) return;
    const targetsRealPromotion = ids.some((id) => {
      const p = ports.find((x) => x.id === id);
      return p && p.execucao_modo === "dry_run" && cred.env === "mainnet";
    });
    const desc = targetsRealPromotion
      ? `Vou trocar a credencial de ${ids.length} portfólio(s) para "${cred.label}" (${cred.env}). Portfólios em dry_run continuam em dry_run — a promoção para mainnet é feita manualmente na página do portfólio.`
      : `Vou trocar a credencial de ${ids.length} portfólio(s) para "${cred.label}" (${cred.env}).`;
    if (!(await confirm({ title: "Trocar credencial em massa?", description: desc, confirmText: "Trocar", tone: cred.env === "mainnet" ? "danger" : "default" }))) return;
    setApplying(true);
    const { error } = await (supabase as any).from("portfolios").update({ credential_id: targetCred }).in("id", ids);
    setApplying(false);
    if (error) { toast.error(error.message); return; }
    toast.success(`Credencial trocada em ${ids.length} portfólio(s).`);
    setSelected({});
    load();
  }

  async function restartPorts(ids: string[]) {
    if (ids.length === 0) { toast.error("Nenhum portfólio selecionado."); return; }
    if (!(await confirm({
      title: "Reiniciar moedas em massa?",
      description: `Vou reiniciar todas as moedas pausadas de ${ids.length} portfólio(s) (limpa erro, tira do pausado e volta pra first_order).`,
      confirmText: "Reiniciar",
    }))) return;
    setRestarting(true);
    let ok = 0, fail = 0;
    for (const id of ids) {
      try { await callEdge("comando", { action: "restart_all_moedas", portfolio_id: id }); ok++; }
      catch (e: any) { fail++; toast.error(`Portfolio ${id.slice(0, 8)}: ${e?.message ?? e}`); }
    }
    setRestarting(false);
    if (ok) toast.success(`${ok} portfólio(s) reiniciado(s)${fail ? ` · ${fail} falha(s)` : ""}`);
    setSelected({});
  }

  async function promoteToTestnet(ids: string[]) {
    if (ids.length === 0) { toast.error("Nenhum portfólio selecionado."); return; }
    const targets = ids
      .map((id) => ports.find((p) => p.id === id))
      .filter((p): p is Port => !!p && p.execucao_modo === "dry_run" && !!p.credential_id);
    if (targets.length === 0) { toast.error("Nada pra promover (só portfólios em dry_run com credencial atrelada)."); return; }
    if (!(await confirm({
      title: "Promover pra testnet?",
      description: `Vou mudar ${targets.length} portfólio(s) de dry_run pra testnet. Passa a mandar ordens de verdade na conta demo da Bitget.`,
      confirmText: "Promover",
    }))) return;
    const { error } = await (supabase as any).from("portfolios").update({ execucao_modo: "testnet" }).in("id", targets.map((t) => t.id));
    if (error) { toast.error(error.message); return; }
    toast.success(`${targets.length} portfólio(s) promovido(s) pra testnet.`);
    setSelected({});
    load();
  }




  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !address.trim() || !privKey.trim()) return;
    if (!address.trim().startsWith("dydx1")) {
      toast.error("Endereço inválido. Deve começar com dydx1... (é o endereço da sua conta dYdX).");
      return;
    }
    const pkClean = privKey.trim().replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]{64}$/.test(pkClean)) {
      toast.error("Chave privada inválida. Cole os 64 caracteres hex mostrados uma única vez na dYdX (com ou sem 0x).");
      return;
    }
    setSaving(true);
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) { setSaving(false); return; }
    const payload: Record<string, unknown> = {
      user_id: u.user.id,
      label: label.trim(),
      exchange: "dydx",
      env,
      api_key: `0x${pkClean}`,
      api_secret: "",
      api_passphrase: null,
      dydx_address: address.trim(),
    };
    const { error } = await (supabase as any).from("exchange_credentials").insert(payload);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(`Credencial dYdX ${env} salva. Endereço e chave privada guardados — nunca voltam para o navegador.`);
    setLabel(""); setAddress(""); setPrivKey(""); setEnv("testnet");
    load();
  }

  async function remove(id: string) {
    // Descobre portfólios que usam essa credencial (para avisar o usuário).
    const { data: linkedPorts } = await (supabase as any)
      .from("portfolios")
      .select("id, nome, execucao_modo")
      .eq("credential_id", id);
    const linked = (linkedPorts ?? []) as { id: string; nome: string; execucao_modo: string }[];
    const realOnes = linked.filter((p) => p.execucao_modo !== "dry_run");

    const desc = linked.length === 0
      ? "Ninguém está usando essa credencial. Vou apagar direto."
      : realOnes.length > 0
        ? `Atenção: ${realOnes.length} portfólio(s) operam REAL com essa chave (${realOnes.map((p) => p.nome).join(", ")}). Vou desatachar (viram dry_run) e apagar. Posições abertas na dYdX NÃO serão fechadas — se precisar fechar, use "Fechar tudo" no portfólio ANTES.`
        : `${linked.length} portfólio(s) usam essa credencial em dry_run. Vou desatachar e apagar.`;

    if (!(await confirm({
      title: "Remover essa credencial?",
      description: desc,
      confirmText: "Remover",
      tone: realOnes.length > 0 ? "danger" : "default",
    }))) return;

    const { data: ok, error } = await (supabase as any).rpc("delete_my_credential", { p_id: id });
    if (error) { toast.error(`Falha ao apagar: ${error.message}`); return; }
    if (!ok) { toast.error("Nada foi apagado (id inexistente ou não é sua)."); return; }
    toast.success("Credencial removida.");
    load();
  }

  return (
    <div className="space-y-5 pb-10">
      <header>
        <h1 className="font-display text-[22px] leading-tight">Credenciais dYdX</h1>
        <p className="mt-1 text-[13px] text-[color:var(--fg-secondary)]">
          Ligue o app à sua conta dYdX v4 para o motor mandar ordens on-chain. Toda credencial nova começa em <b>testnet</b>
          (USDC de faucet). A promoção para mainnet é manual, na página do portfólio.
        </p>
        <p className="mt-2 rounded-[8px] border border-amber-400/30 bg-amber-400/5 p-2 text-[11px] text-amber-300">
          <b>Fase 1 da migração dYdX:</b> preços/mercado do dYdX Indexer já funcionam em dry_run. Abertura/fechamento
          real na testnet/mainnet será liberado assim que o SDK Cosmos for integrado (fase 2). Até lá, portfolios em
          testnet/mainnet pausam a moeda com NATIVE_UNIMPLEMENTED — nada é enviado on-chain.
        </p>
      </header>

      <section className="rounded-[14px] border border-[#1C2230] bg-[#0E1219] p-4">
        <div className="mb-2 flex items-center gap-2 text-[13px]"><ShieldAlert size={15} className="text-[color:var(--accent-gold)]" /> Como criar uma API Trading Key</div>
        <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[color:var(--fg-secondary)]">
          <li>Na dYdX, conecte sua wallet, abra <b>More → API Trading Keys</b> e clique em <b>Generate New API Key</b>.</li>
          <li>Copie o <b>API Wallet Address</b> (dydx1...) e a <b>Private Key</b> (hex 0x...) — a chave é mostrada uma única vez.</li>
          <li>Clique em <b>Authorize API Key</b> para registrar o authenticator on-chain (assinatura da wallet).</li>
          <li>Cole aqui o <b>seu</b> endereço dydx1... (dono da conta) e a chave privada gerada. A chave só assina ordens — não pode sacar.</li>
        </ol>
      </section>

      <form onSubmit={save} className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px]"><KeyRound size={15} /> Nova credencial dYdX</div>
        <div className="grid gap-3">
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Ambiente</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEnv("testnet")}
                className={`flex-1 rounded-[8px] border px-3 py-2 text-[12px] ${env === "testnet" ? "border-emerald-400 bg-emerald-400/10 text-emerald-300" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"}`}>
                Testnet (USDC de faucet)
              </button>
              <button type="button" onClick={() => setEnv("mainnet")}
                className={`flex-1 rounded-[8px] border px-3 py-2 text-[12px] ${env === "mainnet" ? "border-amber-400 bg-amber-400/10 text-amber-300" : "border-[color:var(--border)] text-[color:var(--fg-secondary)]"}`}>
                Mainnet (USDC real)
              </button>
            </div>
            <span className="text-[11px] text-[#8A8F9E]">Testnet: dydx-testnet-4. Mainnet: dYdX Chain.</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Apelido</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={env === "testnet" ? "Ex: dYdX Testnet" : "Ex: dYdX Main"}
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[13px]" />
            <span className="text-[11px] text-[#8A8F9E]">Só serve para você reconhecer.</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Seu endereço dYdX (dono da conta)</span>
            <input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" placeholder="dydx1..."
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
            <span className="text-[11px] text-[#8A8F9E]">É o endereço da sua wallet (canto superior direito na dYdX), não o "API Wallet Address" da chave.</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Chave privada da API Trading Key</span>
            <input type="password" value={privKey} onChange={(e) => setPrivKey(e.target.value)} autoComplete="new-password" placeholder="0x…64 hex…"
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
            <span className="text-[11px] text-[#8A8F9E]">64 caracteres hex, com ou sem 0x. A dYdX mostra uma única vez ao gerar — guarde num password manager também.</span>
          </label>
          <button disabled={saving} className="rounded-[8px] bg-[color:var(--accent-gold)] px-4 py-2 text-[13px] font-medium text-black disabled:opacity-60">
            {saving ? "Salvando…" : "Salvar credencial"}
          </button>
        </div>
      </form>


      {items.length > 0 && ports.length > 0 && (
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
          <div className="mb-2 flex items-center gap-2 text-[13px]"><Repeat2 size={15} /> Trocar credencial em massa</div>
          <p className="mb-3 text-[11px] text-[color:var(--fg-secondary)]">
            Escolha a credencial de destino (teste ou real) e aplique em todos ou só nos selecionados. Portfólios em <b>dry_run</b> permanecem em dry_run — a promoção para mainnet continua sendo feita manualmente na página do portfólio.
          </p>
          <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
            <select value={targetCred} onChange={(e) => setTargetCred(e.target.value)}
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[13px]">
              <option value="">— escolha a credencial de destino —</option>
              {items.map((c) => (
                <option key={c.id} value={c.id}>{c.label} · {c.env} · {c.api_key_masked}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={applying || !targetCred}
              onClick={() => applyCredTo(Object.keys(selected).filter((k) => selected[k]))}
              className="rounded-[8px] border border-[color:var(--border)] px-3 py-2 text-[12px] disabled:opacity-50"
            >
              Aplicar nos selecionados
            </button>
            <button
              type="button"
              disabled={applying || !targetCred}
              onClick={() => applyCredTo(ports.map((p) => p.id))}
              className="rounded-[8px] bg-[color:var(--accent-gold)] px-3 py-2 text-[12px] font-medium text-black disabled:opacity-50"
            >
              Aplicar em todos
            </button>
          </div>
          <div className="mb-2 flex items-center justify-between text-[11px] text-[color:var(--fg-secondary)]">
            <span>{ports.length} portfólio(s) · {Object.values(selected).filter(Boolean).length} selecionado(s)</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelected(Object.fromEntries(ports.map((p) => [p.id, true])))} className="underline">todos</button>
              <button type="button" onClick={() => setSelected({})} className="underline">nenhum</button>
            </div>
          </div>
          <div className="grid gap-1.5 max-h-[280px] overflow-auto">
            {ports.map((p) => {
              const cur = items.find((c) => c.id === p.credential_id);
              return (
                <label key={p.id} className="flex items-center gap-2 rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[12px]">
                  <input type="checkbox" checked={!!selected[p.id]} onChange={(e) => setSelected((s) => ({ ...s, [p.id]: e.target.checked }))} />
                  <span className="flex-1 truncate">{p.nome}</span>
                  <span className={p.execucao_modo === "mainnet" ? "text-amber-400" : "text-emerald-400"}>{p.execucao_modo}</span>
                  <span className="text-[color:var(--fg-secondary)] truncate max-w-[180px]">
                    {cur ? `${cur.label} · ${cur.env}` : "sem credencial"}
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      )}

      {ports.length > 0 && (
        <section className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
          <div className="mb-2 flex items-center gap-2 text-[13px]"><RefreshCw size={15} /> Reiniciar moedas em massa</div>
          <p className="mb-3 text-[11px] text-[color:var(--fg-secondary)]">
            Reinicia todas as moedas pausadas dos portfólios escolhidos (limpa erro e volta pra first_order). Usa a mesma seleção da lista acima.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={restarting}
              onClick={() => restartPorts(Object.keys(selected).filter((k) => selected[k]))}
              className="rounded-[8px] border border-[color:var(--border)] px-3 py-2 text-[12px] disabled:opacity-50"
            >
              Reiniciar selecionados
            </button>
            <button
              type="button"
              disabled={restarting}
              onClick={() => restartPorts(ports.map((p) => p.id))}
              className="rounded-[8px] bg-[color:var(--accent-gold)] px-3 py-2 text-[12px] font-medium text-black disabled:opacity-50"
            >
              Reiniciar todos
            </button>
          </div>
        </section>
      )}

      {ports.some((p) => p.execucao_modo === "dry_run" && p.credential_id) && (
        <section className="rounded-[14px] border border-emerald-400/30 bg-emerald-400/5 p-4">
          <div className="mb-2 flex items-center gap-2 text-[13px] text-emerald-300"><Repeat2 size={15} /> Promover pra testnet em massa</div>
          <p className="mb-3 text-[11px] text-[color:var(--fg-secondary)]">
            Portfólios em <b>dry_run</b> com credencial atrelada passam pra <b>testnet</b>. Enquanto a fase 2 da migração dYdX não estiver pronta, ordens on-chain ficam bloqueadas — moedas pausam com NATIVE_UNIMPLEMENTED. Mainnet continua manual, um por um.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => promoteToTestnet(Object.keys(selected).filter((k) => selected[k]))}
              className="rounded-[8px] border border-emerald-400/40 px-3 py-2 text-[12px] text-emerald-300"
            >
              Promover selecionados
            </button>
            <button
              type="button"
              onClick={() => promoteToTestnet(ports.map((p) => p.id))}
              className="rounded-[8px] bg-emerald-400 px-3 py-2 text-[12px] font-medium text-black"
            >
              Promover todos (dry_run → testnet)
            </button>
          </div>
        </section>
      )}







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
                  {c.dydx_address_masked ? <> · <span className="font-mono">{c.dydx_address_masked}</span></> : null}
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
