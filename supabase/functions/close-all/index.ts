// Fecha posições de um portfólio.
// - DRY-RUN: simula com preço atual + fee taker.
// - NATIVE (testnet/mainnet + credencial): cancelAll + Market reduce-only na Bybit.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds, nativeCloseSymbol } from "../_shared/native-exec.ts";
import { feeUsd } from "../_shared/simfill.ts";
import { bybitFetch, safeJson } from "../_shared/bybit-client.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return new Response("Unauthorized", { status: 401, headers: corsHeaders });

  // Client do usuário (RLS) para autorizar ownership do portfólio.
  const sbUser = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );

  const { portfolio_id } = await req.json();
  if (!portfolio_id) return new Response("Missing portfolio_id", { status: 400, headers: corsHeaders });

  const { data: p, error: pe } = await sbUser.from("portfolios").select("*").eq("id", portfolio_id).maybeSingle();
  if (pe || !p) return new Response("Not found", { status: 404, headers: corsHeaders });

  // Para escrever ordens/estado usamos service_role (RLS agnostic dentro da fn).
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: moedas } = await sb.from("moedas_estado").select("*").eq("portfolio_id", portfolio_id).eq("ciclo_ativo", true);

  // V4 · A1 — modo native fecha de verdade na Bybit.
  const creds = await loadCreds(sb, p);
  if (creds) {
    let total = 0;
    for (const m of moedas ?? []) {
      // nativeCloseSymbol já grava ordens_log (tipo=close_manual) e atualiza
      // lucro_acumulado + perda_dia com pnl real via getLastClosedPnl.
      total += await nativeCloseSymbol(sb, p, m, creds, { tipo: "close_manual" });
    }
    await sb.from("moedas_estado").update({
      ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
      so_usadas: 0, grade: null,
    }).eq("portfolio_id", portfolio_id).eq("ciclo_ativo", true);
    await sb.from("portfolios").update({ parado: true }).eq("id", portfolio_id);
    await sb.from("eventos_log").insert({
      portfolio_id, nivel: "warn",
      mensagem: `[NATIVE] close-all: ${moedas?.length ?? 0} moedas fechadas, pnl ${total.toFixed(2)}.`,
    });
    return new Response(JSON.stringify({ ok: true, native: true, pnl: total }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // DRY-RUN
  let totalPnl = 0;
  let totalFees = 0;
  for (const m of moedas ?? []) {
    const r = await bybitFetch("mainnet", `/v5/market/tickers?category=linear&symbol=${m.symbol}`);
    const j = await safeJson(r, `close-all tickers ${m.symbol}`);
    const price = parseFloat(j?.result?.list?.[0]?.lastPrice) || Number(m.preco_medio);
    const isShort = m.lado === "short";
    const notional = Number(m.preco_medio) * Number(m.qtd_total);
    const pnlPct = isShort
      ? ((Number(m.preco_medio) - price) / Number(m.preco_medio)) * 100
      : ((price - Number(m.preco_medio)) / Number(m.preco_medio)) * 100;
    const fee = feeUsd(notional, "taker");
    const pnlUsd = (pnlPct / 100) * notional - fee;
    totalPnl += pnlUsd;
    totalFees += fee;
    await sb.from("ordens_log").insert({
      portfolio_id, symbol: m.symbol, tipo: "close_manual",
      lado: m.lado, qtd: m.qtd_total, preco: price, pnl_usd: pnlUsd, dry_run: true,
    });
  }
  await sb.from("moedas_estado").update({
    ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
    so_usadas: 0, grade: null,
  }).eq("portfolio_id", portfolio_id).eq("ciclo_ativo", true);
  await sb.from("portfolios").update({
    lucro_acumulado: Number(p.lucro_acumulado) + totalPnl,
    taxas_acumuladas_usd: Number(p.taxas_acumuladas_usd ?? 0) + totalFees,
    parado: true,
  }).eq("id", portfolio_id);

  return new Response(JSON.stringify({ ok: true, native: false, pnl: totalPnl }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
