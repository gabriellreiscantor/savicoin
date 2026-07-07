// Fecha (dry-run) todas as posições abertas de um portfólio e marca parado=true.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return new Response("Unauthorized", { status: 401, headers: corsHeaders });

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );

  const { portfolio_id } = await req.json();
  if (!portfolio_id) return new Response("Missing portfolio_id", { status: 400, headers: corsHeaders });

  const { data: p, error: pe } = await sb.from("portfolios").select("*").eq("id", portfolio_id).maybeSingle();
  if (pe || !p) return new Response("Not found", { status: 404, headers: corsHeaders });

  const { data: moedas } = await sb.from("moedas_estado").select("*").eq("portfolio_id", portfolio_id).eq("ciclo_ativo", true);

  let totalPnl = 0;
  for (const m of moedas ?? []) {
    // Fetch price
    const r = await fetch(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${m.symbol}`);
    const j = await r.json();
    const price = parseFloat(j?.result?.list?.[0]?.lastPrice) || Number(m.preco_medio);
    const isShort = m.lado === "short";
    const pnlPct = isShort
      ? ((Number(m.preco_medio) - price) / Number(m.preco_medio)) * 100
      : ((price - Number(m.preco_medio)) / Number(m.preco_medio)) * 100;
    const pnlUsd = (pnlPct / 100) * Number(m.preco_medio) * Number(m.qtd_total);
    totalPnl += pnlUsd;
    await sb.from("ordens_log").insert({
      portfolio_id, symbol: m.symbol, tipo: "close_manual",
      lado: isShort ? "long" : "short", qtd: m.qtd_total, preco: price, pnl_usd: pnlUsd,
      dry_run: true,
    });
    await sb.from("moedas_estado").update({
      ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0, grade: null,
      lucro_moeda: Number(m.lucro_moeda) + pnlUsd,
    }).eq("id", m.id);
  }

  await sb.from("portfolios").update({
    parado: true,
    lucro_acumulado: Number(p.lucro_acumulado) + totalPnl,
  }).eq("id", portfolio_id);

  await sb.from("eventos_log").insert({
    portfolio_id, nivel: "warn", mensagem: `CLOSE ALL & STOP acionado. PnL: ${totalPnl.toFixed(2)} USD`,
  });

  return new Response(JSON.stringify({ ok: true, pnl: totalPnl }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
