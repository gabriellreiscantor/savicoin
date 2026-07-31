// Fecha uma moeda específica.
// - DRY-RUN: simula com preço atual + fee taker.
// - NATIVE (testnet/mainnet): cancelAll do símbolo + Market reduce-only na Bybit.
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

  const sbUser = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );

  const { portfolio_id, symbol } = await req.json();
  if (!portfolio_id || !symbol) return new Response("Missing fields", { status: 400, headers: corsHeaders });

  const { data: p } = await sbUser.from("portfolios").select("*").eq("id", portfolio_id).maybeSingle();
  if (!p) return new Response("Not found", { status: 404, headers: corsHeaders });

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // Pode haver mais de uma linha por (portfolio, symbol) — legado de hedge (long/short).
  // Prioriza a linha com ciclo vivo; maybeSingle() falharia com múltiplas linhas.
  const { data: mRows } = await sb.from("moedas_estado").select("*")
    .eq("portfolio_id", portfolio_id).eq("symbol", symbol)
    .order("ciclo_ativo", { ascending: false });
  const m = (mRows ?? [])[0];
  if (!m) return new Response("Not found", { status: 404, headers: corsHeaders });

  let pnlUsd = 0;
  let fees = 0;
  const creds = await loadCreds(sb, p);
  let nativeHandled = false;

  if (creds && m.ciclo_ativo) {
    // V4 · A1 — fecha de verdade.
    // nativeCloseSymbol já grava ordens_log (tipo=close_manual) e atualiza
    // lucro_acumulado + perda_dia com pnl real via getLastClosedPnl.
    pnlUsd = await nativeCloseSymbol(sb, p, m, creds, { tipo: "close_manual" });
    nativeHandled = true;
  } else if (m.ciclo_ativo && m.preco_medio) {
    // DRY-RUN
    const r = await bybitFetch("mainnet", `/v5/market/tickers?category=linear&symbol=${symbol}`);
    const j = await safeJson(r, `close-coin tickers ${symbol}`);
    const price = parseFloat(j?.result?.list?.[0]?.lastPrice) || Number(m.preco_medio);
    const isShort = m.lado === "short";
    const notional = Number(m.preco_medio) * Number(m.qtd_total);
    const pnlPct = isShort
      ? ((Number(m.preco_medio) - price) / Number(m.preco_medio)) * 100
      : ((price - Number(m.preco_medio)) / Number(m.preco_medio)) * 100;
    fees = feeUsd(notional, "taker");
    pnlUsd = (pnlPct / 100) * notional - fees;
    await sb.from("ordens_log").insert({
      portfolio_id, symbol, tipo: "close_manual",
      lado: m.lado, qtd: m.qtd_total, preco: price, pnl_usd: pnlUsd, dry_run: true,
    });
  }

  await sb.from("moedas_estado").update({
    ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0, grade: null,
    // first_order=true: libera o próximo ciclo a nascer limpo (engine-tick:406 bloqueia se false).
    first_order: true, next_order: true,
    trailing_armed: false, trailing_peak: null, trailing_alvo: null,
    native_retry_streak: 0, native_retry_motivo: null,
    ciclo_iniciado_em: null, ciclo_origem: null,
    lucro_moeda: Number(m.lucro_moeda) + pnlUsd,
  }).eq("id", m.id);

  // Native já atualizou lucro_acumulado + perda_dia dentro do nativeCloseSymbol.
  if (!nativeHandled) {
    await sb.from("portfolios").update({
      lucro_acumulado: Number(p.lucro_acumulado) + pnlUsd,
      taxas_acumuladas_usd: Number(p.taxas_acumuladas_usd ?? 0) + fees,
    }).eq("id", portfolio_id);
  }

  return new Response(JSON.stringify({ ok: true, native: !!creds, pnl: pnlUsd }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
