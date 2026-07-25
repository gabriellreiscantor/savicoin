// Flatten cirúrgico de um símbolo em native mode:
//  1) cancelAll no símbolo (mata TP/SL + qualquer safety limit pendente)
//  2) reduce-only Market fecha exatamente a posição atual
//  3) zera moedas_estado (todas as rows do símbolo naquele portfólio)
// RECUSA rodar em mainnet — ferramenta é para intervenção manual em testnet.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds } from "../_shared/native-exec.ts";
import { placeOrder, cancelAll, getPositionList } from "../_shared/bybit-client.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const steps: any[] = [];
  const log = (sb: any, pid: string, nivel: string, msg: string) =>
    sb.from("eventos_log").insert({ portfolio_id: pid, nivel, mensagem: `[HL-FLATTEN] ${msg}` });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const engineSecret = req.headers.get("x-engine-secret") ?? "";
    const expected = Deno.env.get("ENGINE_TICK_SECRET") ?? "";
    let uid: string | null = null;
    if (expected && engineSecret === expected) {
      // Admin bypass (uso pontual de intervenção). Ainda exige portfólio testnet.
      uid = null;
    } else {
      const auth = req.headers.get("Authorization") ?? "";
      if (!auth.startsWith("Bearer ")) return new Response(JSON.stringify({ error: "sem auth" }), { status: 401, headers: CORS });
      const token = auth.replace(/^Bearer\s+/i, "");
      const { data: userRes, error: uerr } = await sb.auth.getUser(token);
      if (uerr || !userRes?.user) return new Response(JSON.stringify({ error: "sessão inválida" }), { status: 401, headers: CORS });
      uid = userRes.user.id;
    }

    const { portfolio_id, symbol } = (await req.json().catch(() => ({}))) as { portfolio_id?: string; symbol?: string };
    if (!portfolio_id || !symbol) return new Response(JSON.stringify({ error: "portfolio_id e symbol obrigatórios" }), { status: 400, headers: CORS });

    const { data: p } = await sb.from("portfolios")
      .select("id, user_id, credential_id, execucao_modo, hedge_mode")
      .eq("id", portfolio_id).maybeSingle();
    if (!p) return new Response(JSON.stringify({ error: "portfólio não encontrado" }), { status: 404, headers: CORS });
    if (uid && (p as any).user_id !== uid) return new Response(JSON.stringify({ error: "não autorizado" }), { status: 403, headers: CORS });


    const creds = await loadCreds(sb, p);
    if (!creds) return new Response(JSON.stringify({ error: "credencial não carregou" }), { status: 400, headers: CORS });
    if (creds.env !== "testnet") return new Response(JSON.stringify({ error: `flatten bloqueado em ${creds.env}` }), { status: 400, headers: CORS });

    // 1) Cancel tudo do símbolo (limpa TP/SL + safeties pendentes)
    try {
      const r = await cancelAll(creds, symbol);
      steps.push({ step: "cancelAll", ok: r.retCode === 0, detail: r });
      await log(sb, portfolio_id, "info", `cancelAll ${symbol}: ${r.retMsg ?? "ok"}`);
    } catch (e: any) {
      steps.push({ step: "cancelAll", ok: false, detail: String(e?.message ?? e) });
    }

    // 2) Ler posição atual e fechar reduce-only
    const posList = await getPositionList(creds, symbol);
    const openLeg = (posList?.list ?? []).find((x: any) => parseFloat(x?.size ?? "0") > 0);
    if (!openLeg) {
      await log(sb, portfolio_id, "info", `${symbol} sem posição aberta — só reset local.`);
      steps.push({ step: "close", ok: true, detail: "sem posição" });
    } else {
      const size = openLeg.size;
      const isLong = String(openLeg.side) !== "Sell";
      const closeSide = isLong ? "Sell" : "Buy";
      const r = await placeOrder(creds, {
        symbol, side: closeSide, orderType: "Market",
        qty: size, positionIdx: 0, reduceOnly: true, timeInForce: "IOC",
        orderLinkId: `flatten-${Date.now()}`,
      });
      steps.push({ step: "close_reduce_only", ok: r.retCode === 0, detail: r });
      await log(sb, portfolio_id, "info", `close ${closeSide} ${size} ${symbol}: ${r.retMsg ?? "ok"} (oid ${r?.result?.orderId ?? "?"})`);
    }

    // 3) Reset local moedas_estado (todas as rows do símbolo, long+short hint)
    await sb.from("moedas_estado").update({
      ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
      so_usadas: 0, grade: null, first_order: true, next_order: true,
      reconcile_status: null, reconcile_note: null, reconcile_drift_streak: 0,
      ciclo_iniciado_em: null, ciclo_origem: null, funding_last_at: null,
      stale_alerted: false,
    }).eq("portfolio_id", portfolio_id).eq("symbol", symbol);
    steps.push({ step: "reset_state", ok: true });
    await log(sb, portfolio_id, "warn", `⚠️ FLATTEN completo em ${symbol}. Estado local zerado; próxima decisão será base nova.`);

    return new Response(JSON.stringify({ ok: true, steps }, null, 2), { headers: CORS });
  } catch (e: any) {
    return new Response(JSON.stringify({ ok: false, error: String(e?.message ?? e), steps }, null, 2), { status: 500, headers: CORS });
  }
});
