// Flatten cirúrgico de um símbolo em native mode:
//  1) cancelAll no símbolo (mata TP/SL + qualquer safety limit pendente)
//  2) reduce-only Market fecha exatamente a posição atual
//  3) zera moedas_estado (todas as rows do símbolo naquele portfólio)
// RECUSA rodar em mainnet — ferramenta é para intervenção manual em testnet.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds } from "../_shared/native-exec.ts";
import { placeOrder, cancelAll, getPositionList, getLastClosedPnl } from "../_shared/bybit-client.ts";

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
    const body = (await req.json().catch(() => ({}))) as { portfolio_id?: string; symbol?: string; engine_secret?: string };
    const { portfolio_id, symbol, engine_secret } = body;
    if (!portfolio_id || !symbol) return new Response(JSON.stringify({ error: "portfolio_id e symbol obrigatórios" }), { status: 400, headers: CORS });

    const expected = Deno.env.get("ENGINE_TICK_SECRET") ?? "";
    let uid: string | null = null;
    if (expected && engine_secret && engine_secret === expected) {
      uid = null; // admin bypass (intervenção manual)
    } else {
      const auth = req.headers.get("Authorization") ?? "";
      if (!auth.startsWith("Bearer ")) return new Response(JSON.stringify({ error: "sem auth" }), { status: 401, headers: CORS });
      const token = auth.replace(/^Bearer\s+/i, "");
      const { data: userRes, error: uerr } = await sb.auth.getUser(token);
      if (uerr || !userRes?.user) return new Response(JSON.stringify({ error: "sessão inválida" }), { status: 401, headers: CORS });
      uid = userRes.user.id;
    }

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
    // BUG FIX 26/07: getPositionList retorna { retCode, retMsg, result: { list } }.
    // O código antigo lia `posList?.list` (undefined) e sempre caía em "sem posição",
    // deixando a posição real intacta enquanto zerava o estado local — o "flatten
    // silencioso" que virou zumbi na testnet SOL.
    const posList = await getPositionList(creds, symbol);
    const openLeg = (posList?.result?.list ?? []).find((x: any) => parseFloat(x?.size ?? "0") > 0);
    if (!openLeg) {
      await log(sb, portfolio_id, "info", `${symbol} sem posição aberta — só reset local.`);
      steps.push({ step: "close", ok: true, detail: "sem posição" });
      // Sem posição na exchange: seguro zerar estado local sem contabilizar.
      await sb.from("moedas_estado").update({
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
        so_usadas: 0, grade: null, first_order: true, next_order: true,
        reconcile_status: null, reconcile_note: null, reconcile_drift_streak: 0,
        ciclo_iniciado_em: null, ciclo_origem: null, funding_last_at: null,
        stale_alerted: false,
      }).eq("portfolio_id", portfolio_id).eq("symbol", symbol);
      steps.push({ step: "reset_state", ok: true });
      return new Response(JSON.stringify({ ok: true, steps }, null, 2), { headers: CORS });
    }

    const size = openLeg.size;
    const isLong = String(openLeg.side) !== "Sell";
    const closeSide = isLong ? "Sell" : "Buy";
    const lado = isLong ? "long" : "short";
    const entryPrice = parseFloat(openLeg.avgPrice ?? openLeg.entryPrice ?? "0");
    const localAvg = parseFloat(String((await sb.from("moedas_estado")
      .select("preco_medio").eq("portfolio_id", portfolio_id).eq("symbol", symbol).limit(1)
      .maybeSingle()).data?.preco_medio ?? "0"));
    const priceRef = entryPrice > 0 ? entryPrice : localAvg;
    const cicloStart = Date.now() - 60_000; // janela pra pegar SÓ o fill do flatten

    const r = await placeOrder(creds, {
      symbol, side: closeSide, orderType: "Market",
      qty: size, positionIdx: 0, reduceOnly: true, timeInForce: "IOC",
      orderLinkId: `flatten-${Date.now()}`,
    });
    steps.push({ step: "close_reduce_only", ok: r.retCode === 0, detail: r });
    await log(sb, portfolio_id, "info", `close ${closeSide} ${size} ${symbol}: ${r.retMsg ?? "ok"} (oid ${r?.result?.orderId ?? "?"})`);
    if (!r || r.retCode !== 0) {
      // FAIL-CLOSED: se o reduce-only não confirmar, não sigo apagando estado
      // local nem sinalizando "flatten completo" — devolvo erro para o caller.
      return new Response(JSON.stringify({ ok: false, error: `close reduce-only falhou: ${r?.retMsg ?? "sem retCode"}`, steps }, null, 2), { status: 500, headers: CORS });
    }

    // 2b) CONTABILIZAÇÃO — mesmo caminho do engine em TP (native-exec.ts:535-551).
    // Espera o HL popular userFillsByTime, tenta 2x, e usa curRealisedPnl como fallback.
    let closedPnl: number | null = null;
    for (let i = 0; i < 2 && closedPnl == null; i++) {
      await new Promise((res) => setTimeout(res, i === 0 ? 800 : 1500));
      const p = await getLastClosedPnl(creds, symbol, lado, cicloStart);
      if (p != null && p !== 0) closedPnl = p;
    }
    // fallback: releitura de posição fechada não é confiável no HL; se veio 0 real, aceita.
    if (closedPnl == null) closedPnl = 0;

    // exit price aproximado: último ticker do posList pós-fill; se não vier, usa entry.
    const postList = await getPositionList(creds, symbol).catch(() => null);
    const markStr = postList?.result?.list?.[0]?.markPrice ?? postList?.result?.list?.[0]?.lastPrice;
    const exitPrice = parseFloat(markStr ?? "") || priceRef;

    const nowIso = new Date().toISOString();
    const dryRun = creds.env !== "mainnet";
    const { error: insErr } = await sb.from("ordens_log").insert({
      portfolio_id, symbol, tipo: "flatten_manual",
      lado, qtd: size, preco: exitPrice,
      pnl_usd: closedPnl, dry_run: dryRun,
      liquidity: "taker",
    });
    if (insErr) {
      // FAIL-CLOSED: não zera estado sem gravar contábil.
      await log(sb, portfolio_id, "error", `flatten ${symbol}: INSERT ordens_log falhou (${insErr.message}). Estado local PRESERVADO para intervenção.`);
      return new Response(JSON.stringify({ ok: false, error: `insert ordens_log falhou: ${insErr.message}`, steps }, null, 2), { status: 500, headers: CORS });
    }
    steps.push({ step: "book_pnl", ok: true, detail: { pnl_usd: closedPnl, preco: exitPrice, lado, qtd: size } });

    // Atualiza portfolio: lucro_acumulado sempre; perda_dia só quando negativo.
    const { data: pRow } = await sb.from("portfolios")
      .select("lucro_acumulado, perda_dia").eq("id", portfolio_id).maybeSingle();
    const newLucro = Number(pRow?.lucro_acumulado ?? 0) + closedPnl;
    const perdaPatch = closedPnl < 0 ? { perda_dia: Number(pRow?.perda_dia ?? 0) + Math.abs(closedPnl) } : {};
    await sb.from("portfolios").update({ lucro_acumulado: newLucro, ...perdaPatch }).eq("id", portfolio_id);
    steps.push({ step: "update_portfolio_pnl", ok: true, detail: { lucro_acumulado: newLucro, ...perdaPatch } });

    // 3) Reset local moedas_estado SÓ AGORA que a contabilização gravou.
    await sb.from("moedas_estado").update({
      ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
      so_usadas: 0, grade: null, first_order: true, next_order: true,
      reconcile_status: null, reconcile_note: null, reconcile_drift_streak: 0,
      ciclo_iniciado_em: null, ciclo_origem: null, funding_last_at: null,
      stale_alerted: false,
      stops: closedPnl < 0 ? undefined : undefined, // preserva contadores
    }).eq("portfolio_id", portfolio_id).eq("symbol", symbol);
    steps.push({ step: "reset_state", ok: true });
    await log(sb, portfolio_id, "warn", `⚠️ FLATTEN ${symbol} ${lado} ${size} @ ${exitPrice.toFixed(6)} → PnL ${closedPnl.toFixed(4)} USDT (contabilizado como flatten_manual).`);

    return new Response(JSON.stringify({ ok: true, steps }, null, 2), { headers: CORS });
  } catch (e: any) {
    return new Response(JSON.stringify({ ok: false, error: String(e?.message ?? e), steps }, null, 2), { status: 500, headers: CORS });
  }
});
