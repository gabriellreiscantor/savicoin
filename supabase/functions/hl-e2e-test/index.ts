// End-to-end assinado na TESTNET Hyperliquid (item 11).
// Fluxo: abre $10 notional em XRP long → confirma fill (userFills) → seta TP/SL
// via trigger → cancela → fecha reduce-only. Loga cada etapa em eventos_log
// e devolve pra quem chamou. RECUSA rodar em mainnet.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds } from "../_shared/native-exec.ts";
import { placeOrder, cancelAll, setTradingStop } from "../_shared/bybit-client.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

const SYMBOL = "SOLUSDT"; // testnet HL não lista XRP; SOL tem liquidez e preço acessível
const NOTIONAL_USD = 12; // mínimo HL = $10; margem de segurança
const TP_PCT = 0.02;
const SL_PCT = 0.02;

type Step = { step: string; ok: boolean; detail: any; ms: number };

async function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const steps: Step[] = [];
  const log = (sb: any, pid: string, nivel: string, msg: string) =>
    sb.from("eventos_log").insert({ portfolio_id: pid, nivel, mensagem: `[HL-E2E] ${msg}` });
  const timed = async (label: string, fn: () => Promise<any>) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      steps.push({ step: label, ok: true, detail, ms: Date.now() - t0 });
      return detail;
    } catch (e: any) {
      steps.push({ step: label, ok: false, detail: String(e?.message ?? e), ms: Date.now() - t0 });
      throw e;
    }
  };

  try {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return new Response(JSON.stringify({ error: "sem auth" }), { status: 401, headers: CORS });
    const token = auth.replace(/^Bearer\s+/i, "");
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: userRes, error: uerr } = await sb.auth.getUser(token);
    if (uerr || !userRes?.user) return new Response(JSON.stringify({ error: "sessão inválida" }), { status: 401, headers: CORS });
    const uid = userRes.user.id;
    const { portfolio_id } = (await req.json().catch(() => ({}))) as { portfolio_id?: string };
    if (!portfolio_id) return new Response(JSON.stringify({ error: "portfolio_id obrigatório" }), { status: 400, headers: CORS });

    const { data: p } = await sb.from("portfolios")
      .select("id, user_id, credential_id, execucao_modo, hedge_mode")
      .eq("id", portfolio_id).maybeSingle();
    if (!p) return new Response(JSON.stringify({ error: "portfólio não encontrado" }), { status: 404, headers: CORS });
    if ((p as any).user_id !== uid) return new Response(JSON.stringify({ error: "não autorizado" }), { status: 403, headers: CORS });

    const creds = await loadCreds(sb, p);
    if (!creds) {
      return new Response(JSON.stringify({ ok: false, error: "credencial não carregou (ver eventos_log)" }), { status: 400, headers: CORS });
    }
    if (creds.env !== "testnet") {
      const msg = `E2E BLOQUEADO em ${creds.env} — só roda em testnet.`;
      await log(sb, portfolio_id, "error", msg);
      return new Response(JSON.stringify({ ok: false, error: msg }), { status: 400, headers: CORS });
    }

    await log(sb, portfolio_id, "info", `iniciado (${SYMBOL}, notional $${NOTIONAL_USD}).`);

    // 1) Fetch mark
    const mark = await timed("mark_price", async () => {
      const r = await fetch("https://api.hyperliquid-testnet.xyz/info", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "allMids" }),
      });
      const j = await r.json();
      const px = parseFloat(j?.XRP ?? "0");
      if (!px) throw new Error("mark XRP indisponível");
      return px;
    });

    const qty = (NOTIONAL_USD / mark).toString();

    // 2) Open market long
    const openRes = await timed("open_market_long", async () => {
      const r = await placeOrder(creds, {
        symbol: SYMBOL, side: "Buy", orderType: "Market",
        qty, positionIdx: 0, timeInForce: "IOC",
        orderLinkId: `e2e-open-${Date.now()}`,
      });
      if (r.retCode !== 0) throw new Error(r.retMsg);
      return r;
    });
    await log(sb, portfolio_id, "info", `✅ open: oid=${(openRes as any)?.result?.orderId ?? "?"} @ ~${mark}`);

    // 3) Confirm fill via userFills
    await sleep(1500);
    const fillInfo = await timed("confirm_fill", async () => {
      const r = await fetch("https://api.hyperliquid-testnet.xyz/info", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "userFills", user: creds.wallet_address }),
      });
      const j = await r.json();
      const arr = Array.isArray(j) ? j : [];
      const recent = arr.filter((f: any) => f?.coin === "XRP").slice(0, 5);
      if (recent.length === 0) throw new Error("nenhum fill em XRP nos últimos");
      return { count: recent.length, top: recent[0] };
    });

    // 4) Set TP/SL triggers
    const tpPrice = (mark * (1 + TP_PCT)).toString();
    const slPrice = (mark * (1 - SL_PCT)).toString();
    await timed("set_tp_sl_triggers", async () => {
      const r = await setTradingStop(creds, {
        symbol: SYMBOL, positionIdx: 0,
        takeProfit: tpPrice, stopLoss: slPrice,
        tpTriggerBy: "LastPrice", slTriggerBy: "LastPrice",
      });
      if (r.retCode !== 0) throw new Error(r.retMsg);
      return r;
    });
    await log(sb, portfolio_id, "info", `✅ triggers postados (TP ${tpPrice}, SL ${slPrice}).`);

    // 5) cancelAll (limpa triggers)
    await sleep(500);
    await timed("cancel_all", async () => {
      const r = await cancelAll(creds, SYMBOL);
      if (r.retCode !== 0) throw new Error(r.retMsg);
      return r;
    });
    await log(sb, portfolio_id, "info", `✅ cancel batch executado.`);

    // 6) Close reduce-only
    await sleep(500);
    const closeRes = await timed("close_reduce_only", async () => {
      const r = await placeOrder(creds, {
        symbol: SYMBOL, side: "Sell", orderType: "Market",
        qty, positionIdx: 0, reduceOnly: true, timeInForce: "IOC",
        orderLinkId: `e2e-close-${Date.now()}`,
      });
      if (r.retCode !== 0) throw new Error(r.retMsg);
      return r;
    });
    await log(sb, portfolio_id, "info", `✅ close: oid=${(closeRes as any)?.result?.orderId ?? "?"}. E2E COMPLETO.`);

    return new Response(JSON.stringify({ ok: true, env: creds.env, mark, qty, steps }, null, 2), { headers: CORS });
  } catch (e: any) {
    return new Response(JSON.stringify({ ok: false, error: String(e?.message ?? e), steps }, null, 2), { status: 500, headers: CORS });
  }
});
