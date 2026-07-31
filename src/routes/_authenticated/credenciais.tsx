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
      { title: "Credenciais Hyperliquid · SaviCoin" },
      { name: "description", content: "Gerencie API Wallets da Hyperliquid por ambiente (testnet obrigatório para começar)." },
    ],
  }),
  component: CredsPage,
});

type Cred = { id: string; label: string; exchange: string; env: string; api_key_masked: string; wallet_address_masked: string | null; created_at: string };
type Port = { id: string; nome: string; execucao_modo: string; credential_id: string | null };

const cleanHexInput = (value: string) => value.replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
const evmAddressRegex = /^0x[0-9a-f]{40}$/i;
const privateKeyRegex = /^[0-9a-f]{64}$/i;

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
      // LAB não recebe credencial: é simulação local por definição (guard no banco).
      .eq("is_lab", false)
      .is("archived_at", null)
      .order("nome", { ascending: true });

    setPorts((pdata as Port[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function applyCredTo(ids: string[]) {
    if (!targetCred) { toast.error("Escolha a credencial de destino."); return; }
    if (ids.length === 0) { toast.error("Nenhum portfólio selecionado."); return; }
    const cred = items.find((c) => c.id === targetCred);
    if (!cred) return;
    const targets = ids
      .map((id) => ports.find((x) => x.id === id))
      .filter((p): p is Port => !!p);

    // Guard de env: bloquear mismatch quando não há promoção possível.
    // - cred testnet em portfolio já mainnet → mismatch (loadCreds rejeitaria em runtime)
    // - cred mainnet em portfolio já em testnet → mismatch (mainnet_ramp_guard força passar por testnet só na página individual)
    const conflicts = targets.filter((p) => {
      if (p.execucao_modo === "dry_run") return false; // dry_run: promoção ou continua dry_run, sem conflito
      return p.execucao_modo !== cred.env;
    });
    if (conflicts.length > 0) {
      toast.error(
        `Conflito de ambiente: ${conflicts.length} portfólio(s) já rodam em modo diferente da credencial "${cred.env}" (${conflicts.slice(0, 3).map((c) => `${c.nome} · ${c.execucao_modo}`).join(", ")}${conflicts.length > 3 ? "…" : ""}). Ajuste o modo desses portfólios primeiro na página individual.`,
      );
      return;
    }

    // Promover dry_run → testnet só para credencial testnet (mesma regra da página do portfólio).
    // Mainnet continua manual portfólio a portfólio (mainnet_ramp_guard bloqueia pulo direto).
    const willPromote = cred.env === "testnet"
      ? targets.filter((p) => p.execucao_modo === "dry_run").map((p) => p.id)
      : [];

    const descBase = `Vou vincular a credencial "${cred.label}" (${cred.env}) a ${ids.length} portfólio(s).`;
    const descPromote = willPromote.length > 0
      ? ` ${willPromote.length} portfólio(s) em dry_run serão promovidos para testnet (mesma regra da página individual).`
      : cred.env === "mainnet"
        ? " Portfólios em dry_run continuam em dry_run — promoção para mainnet é manual, portfólio a portfólio."
        : "";
    if (!(await confirm({
      title: "Trocar credencial em massa?",
      description: descBase + descPromote,
      confirmText: "Trocar",
      tone: cred.env === "mainnet" ? "danger" : "default",
    }))) return;

    // Pré-check universe HL: quais pares dos portfólios alvo NÃO existem no env da credencial?
    // Sem isso, moedas ausentes ficam em silêncio de dias (aconteceu com XRP em testnet).
    setApplying(true);
    try {
      const { data: cfgs } = await (supabase as any)
        .from("moedas_config")
        .select("portfolio_id, symbol")
        .in("portfolio_id", ids);
      const symbols = Array.from(new Set(((cfgs as any[]) ?? []).map((c) => c.symbol)));
      if (symbols.length > 0) {
        const chk: any = await callEdge("hl-universe-check", { env: cred.env, symbols });
        if (chk?.faltantes?.length > 0) {
          const lista = chk.faltantes.join(", ");
          const sug = (chk.sugestoes ?? []).slice(0, 5).join(", ");
          const seguir = await confirm({
            title: "Pares ausentes no universe",
            description: `Estes pares não existem na Hyperliquid ${cred.env}: ${lista}. O engine vai pausar cada moeda ausente com aviso claro. Sugestões válidas: ${sug}. Trocar credencial mesmo assim?`,
            confirmText: "Vincular mesmo assim",
            tone: "danger",
          });
          if (!seguir) { setApplying(false); return; }
        }
      }
    } catch (e: any) {
      // Universe check é preventivo — se falhar, seguimos com aviso mas não bloqueia.
      toast.warning(`Não deu pra checar universe HL: ${e?.message ?? e}`);
    }

    const { error } = await (supabase as any).from("portfolios").update({ credential_id: targetCred }).in("id", ids);
    if (!error && willPromote.length > 0) {
      const { error: pErr } = await (supabase as any).from("portfolios").update({ execucao_modo: "testnet" }).in("id", willPromote);
      if (pErr) { setApplying(false); toast.error(`Credencial vinculada, mas promoção falhou: ${pErr.message}`); load(); return; }
    }
    setApplying(false);
    if (error) { toast.error(error.message); return; }
    toast.success(
      `Credencial trocada em ${ids.length} portfólio(s)${willPromote.length > 0 ? ` · ${willPromote.length} promovido(s) pra testnet` : ""}.`,
    );
    setSelected({});
    load();

    // Smoke test da assinatura HL nos portfólios que já saíram do dry_run
    // (ou seja, credencial de fato entra em uso). Silencioso — resultado só em eventos_log.
    const smokeIds = targets
      .filter((p) => cred.env === "testnet" || p.execucao_modo === "mainnet")
      .map((p) => p.id);
    if (smokeIds.length > 0) {
      Promise.allSettled(smokeIds.map((id) => callEdge("hl-smoke-test", { portfolio_id: id })))
        .then((results) => {
          const ok = results.filter((r) => r.status === "fulfilled" && (r.value as any)?.ok).length;
          const fail = results.length - ok;
          if (fail === 0) toast.success(`Assinatura HL validada em ${ok} portfólio(s).`);
          else toast.error(`Smoke test HL: ${ok} ok · ${fail} falha(s). Veja eventos_log.`);
        });
    }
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
      description: `Vou mudar ${targets.length} portfólio(s) de dry_run pra testnet. Passa a mandar ordens de verdade na conta de teste da Hyperliquid.`,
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
    const addr = cleanHexInput(address).toLowerCase();
    if (!evmAddressRegex.test(addr)) {
      toast.error("Endereço inválido. Deve ser um endereço EVM 0x… com 42 caracteres (é o endereço da sua conta na Hyperliquid).");
      return;
    }
    const pkRaw = cleanHexInput(privKey);
    const pkClean = pkRaw.replace(/^0x/i, "");
    if (!privateKeyRegex.test(pkClean)) {
      const detail = evmAddressRegex.test(pkRaw)
        ? "Esse valor parece um endereço 0x… de 42 caracteres, não a private key da API Wallet."
        : `Após remover espaços/quebras, vieram ${pkClean.length}/64 caracteres hex.`;
      toast.error(`Chave privada inválida. ${detail}`);
      return;
    }
    setSaving(true);
    try {
      await callEdge("store-credential", {
        label: label.trim(),
        env,
        wallet_address: addr,
        api_key: `0x${pkClean.toLowerCase()}`,
      });
      toast.success(`Credencial Hyperliquid ${env} salva (chave privada criptografada AES-256-GCM em repouso).`);
      setLabel(""); setAddress(""); setPrivKey(""); setEnv("testnet");
      load();
    } catch (err: any) {
      toast.error(`Falha ao salvar: ${err?.message ?? err}`);
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    const { data: linkedPorts } = await (supabase as any)
      .from("portfolios")
      .select("id, nome, execucao_modo")
      .eq("credential_id", id);
    const linked = (linkedPorts ?? []) as { id: string; nome: string; execucao_modo: string }[];
    const realOnes = linked.filter((p) => p.execucao_modo !== "dry_run");

    const desc = linked.length === 0
      ? "Ninguém está usando essa credencial. Vou apagar direto."
      : realOnes.length > 0
        ? `Atenção: ${realOnes.length} portfólio(s) operam REAL com essa chave (${realOnes.map((p) => p.nome).join(", ")}). Vou desatachar (viram dry_run) e apagar. Posições abertas na Hyperliquid NÃO serão fechadas — se precisar fechar, use "Fechar tudo" no portfólio ANTES.`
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
        <h1 className="font-display text-[22px] leading-tight">Credenciais Hyperliquid</h1>
        <p className="mt-1 text-[13px] text-[color:var(--fg-secondary)]">
          Ligue o app à sua conta Hyperliquid para o motor mandar ordens. Toda credencial nova começa em <b>testnet</b>
          {" "}(USDC de faucet). A promoção para mainnet é manual, na página do portfólio.
        </p>
        <p className="mt-2 rounded-[8px] border border-emerald-400/30 bg-emerald-400/5 p-2 text-[11px] text-emerald-300">
          <b>Fase 1 — fundação segura ativa.</b> Chaves privadas são criptografadas em repouso (AES-256-GCM) e só
          decifradas em memória durante o tick. O executor Hyperliquid nativo está atrás de uma flag global
          (<code>native_hl_enabled</code>) — enquanto estiver desligado, portfolios em testnet/mainnet seguem
          simulando. Assinatura EIP-712 validada contra 4 vetores canônicos do hyperliquid-python-sdk.
          Ordens reais (placeOrder/cancel/TP-SL) entram na Fase 2, após validação da testnet.
        </p>
      </header>

      <section className="rounded-[14px] border border-[#1C2230] bg-[#0E1219] p-4">
        <div className="mb-2 flex items-center gap-2 text-[13px]"><ShieldAlert size={15} className="text-[color:var(--accent-gold)]" /> Como criar uma API Wallet</div>
        <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[color:var(--fg-secondary)]">
          <li>Entre em <b>app.hyperliquid.xyz</b> (mainnet) ou <b>app.hyperliquid-testnet.xyz</b> (testnet) com sua wallet.</li>
          <li>Abra o menu do canto superior direito → <b>API</b> e clique em <b>Generate</b> uma nova API Wallet.</li>
          <li>Copie o <b>API Wallet Address</b> (0x…) e a <b>Private Key</b> (hex 0x…, 64 chars) — a chave só é mostrada <b>uma vez</b>.</li>
          <li>Clique em <b>Authorize</b> na Hyperliquid para registrar essa API Wallet como signer da sua conta principal.</li>
          <li>Cole aqui o <b>seu endereço principal</b> (o da wallet que conectou, dono da conta) e a chave privada da API Wallet gerada. Essa chave só assina ordens — <b>não pode sacar</b>.</li>
        </ol>
      </section>

      <form onSubmit={save} className="rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px]"><KeyRound size={15} /> Nova credencial Hyperliquid</div>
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
            <span className="text-[11px] text-[#8A8F9E]">Testnet: api.hyperliquid-testnet.xyz · Mainnet: api.hyperliquid.xyz</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Apelido</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={env === "testnet" ? "Ex: Hyperliquid Testnet" : "Ex: Hyperliquid Main"}
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-[13px]" />
            <span className="text-[11px] text-[#8A8F9E]">Só serve para você reconhecer.</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Seu endereço EVM (dono da conta)</span>
            <input value={address} onChange={(e) => setAddress(cleanHexInput(e.target.value))} autoComplete="off" placeholder="0x…40 hex…"
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
            <span className="text-[11px] text-[#8A8F9E]">É o endereço da wallet que você conectou na Hyperliquid (canto superior direito) — não o "API Wallet Address" da chave.</span>
          </label>
          <label className="grid gap-1">
            <span className="text-[11px] text-[color:var(--fg-secondary)]">Chave privada da API Wallet</span>
            <input type="password" value={privKey} onChange={(e) => setPrivKey(cleanHexInput(e.target.value))} autoComplete="new-password" placeholder="0x…64 hex…"
              className="rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 font-mono text-[12px]" />
            <span className="text-[11px] text-[#8A8F9E]">64 caracteres hex, com ou sem 0x. A Hyperliquid mostra uma única vez ao gerar — guarde num password manager também.</span>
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
            Escolha a credencial de destino e aplique em todos ou só nos selecionados. Credencial <b>testnet</b> vinculada a um portfólio em <b>dry_run</b> promove automático pra <b>testnet</b> (mesma regra da página individual). Credencial <b>mainnet</b> só vincula — promoção pra mainnet segue manual, portfólio a portfólio. Portfólios com modo diferente do env da credencial são bloqueados (evita mismatch em runtime).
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
                  <span className={p.execucao_modo === "mainnet" ? "text-amber-400" : p.execucao_modo === "testnet" ? "text-emerald-400" : "text-[color:var(--fg-secondary)]"}>{p.execucao_modo}</span>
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
            Portfólios em <b>dry_run</b> com credencial atrelada passam pra <b>testnet</b> e começam a mandar ordens reais na <b>Hyperliquid testnet</b> (dinheiro fake). Mainnet continua manual, um por um.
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
                  {c.wallet_address_masked ? <> · <span className="font-mono">{c.wallet_address_masked}</span></> : null}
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
