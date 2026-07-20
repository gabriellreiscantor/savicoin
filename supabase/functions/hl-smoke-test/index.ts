// Smoke test da assinatura EIP-712 contra a testnet Hyperliquid.
// Recebe { portfolio_id }, carrega credencial, chama updateLeverage(BTC, 3x) e
// registra o resultado em eventos_log. Não altera nenhuma posição — updateLeverage
// só ajusta o parâmetro de leverage e serve como "hello world" da API assinada.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds } from "../_shared/native-exec.ts";
import { setLeverage, walletBalance } from "../_shared/bybit-client.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "sem autorização" }), { status: 401, headers: CORS });
    }
    const token = auth.replace(/^Bearer\s+/i, "");
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: userRes, error: uerr } = await sb.auth.getUser(token);
    if (uerr || !userRes?.user) {
      return new Response(JSON.stringify({ error: "sessão inválida" }), { status: 401, headers: CORS });
    }
    const uid = userRes.user.id;
    const { portfolio_id, symbol } = (await req.json().catch(() => ({}))) as { portfolio_id?: string; symbol?: string };
    if (!portfolio_id) {
      return new Response(JSON.stringify({ error: "portfolio_id obrigatório" }), { status: 400, headers: CORS });
    }
    const { data: p, error: pErr } = await sb
      .from("portfolios")
      .select("id, user_id, credential_id, execucao_modo, hedge_mode, capital_usd, equity_guard_cut_loss_usd")
      .eq("id", portfolio_id)
      .maybeSingle();
    if (pErr || !p) {
      return new Response(JSON.stringify({ error: "portfólio não encontrado" }), { status: 404, headers: CORS });
    }
    if ((p as any).user_id !== uid) {
      return new Response(JSON.stringify({ error: "não autorizado" }), { status: 403, headers: CORS });
    }
    if (!(p as any).credential_id || (p as any).execucao_modo === "dry_run") {
      const msg = "smoke test HL: portfólio sem credencial vinculada ou em dry_run — nada a validar.";
      await sb.from("eventos_log").insert({ portfolio_id, nivel: "info", mensagem: msg });
      return new Response(JSON.stringify({ ok: false, skipped: true, mensagem: msg }), { headers: CORS });
    }
    const creds = await loadCreds(sb, p);
    if (!creds) {
      return new Response(
        JSON.stringify({ ok: false, error: "credencial não carregou (ver eventos_log)" }),
        { status: 400, headers: CORS },
      );
    }

    // 1) Wallet balance real da conta HL — bruto, antes do smoke.
    const eq = await walletBalance(creds);
    const capital = Number((p as any).capital_usd ?? 0);
    const cut = Number((p as any).equity_guard_cut_loss_usd ?? 0);
    if (eq != null) {
      const alerta = cut > 0 && eq < cut
        ? ` ⚠️ accountValue ($${eq.toFixed(2)}) MENOR que equity guard cut ($${cut.toFixed(2)}) — faucet insuficiente, engine tripa antes do 1º ciclo.`
        : "";
      await sb.from("eventos_log").insert({
        portfolio_id,
        nivel: alerta ? "warning" : "info",
        mensagem: `saldo HL ${creds.env}: accountValue=$${eq.toFixed(2)} · capital=$${capital.toFixed(2)} · cut=$${cut.toFixed(2)}${alerta}`,
      });
    }

    // 2) setLeverage no símbolo pedido (default BTC) pra validar EIP-712 no par novo.
    const target = symbol ?? "BTCUSDT";
    const r = await setLeverage(creds, { symbol: target, positionIdx: 0, leverage: 3 });
    if (r.retCode === 0) {
      const msg = `✅ assinatura HL validada (updateLeverage ${target} 3x em ${creds.env}).`;
      await sb.from("eventos_log").insert({ portfolio_id, nivel: "info", mensagem: msg });
      return new Response(JSON.stringify({
        ok: true, env: creds.env, symbol: target,
        wallet_balance_usd: eq, capital_usd: capital, cut_usd: cut,
        retMsg: r.retMsg,
      }), { headers: CORS });
    }
    const msg = `❌ smoke test HL falhou (${target}): ${r.retMsg}`;
    await sb.from("eventos_log").insert({ portfolio_id, nivel: "error", mensagem: msg });
    return new Response(JSON.stringify({ ok: false, symbol: target, wallet_balance_usd: eq, error: r.retMsg }), { status: 400, headers: CORS });
  } catch (e: any) {
    return new Response(JSON.stringify({ error: String(e?.message ?? e) }), { status: 500, headers: CORS });
  }
});
