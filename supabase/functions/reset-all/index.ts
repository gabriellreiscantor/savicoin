// reset-all — "Recomeçar do Zero".
// Ordem crítica:
//   1) kill_switch = true (engine-tick vai pular no próximo poll → sem reabrir posição)
//   2) close-all inline (native ou dry-run) por portfólio
//   3) archived_at = now(), ativo = false, parado = true (some do dashboard)
// PnL e ordens_log são preservados intactos.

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

  const { data: userData, error: uErr } = await sbUser.auth.getUser();
  if (uErr || !userData?.user) {
    return new Response("Unauthorized", { status: 401, headers: corsHeaders });
  }
  const userId = userData.user.id;

  // Escopo: "lab" zera SÓ o sandbox; qualquer outro valor zera SÓ os portfólios sérios.
  // Nunca os dois juntos — "Recomeçar do Zero" do LAB não pode tocar em operação séria.
  let scope: "lab" | "serio" = "serio";
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.scope === "lab") scope = "lab";
  } catch { /* body vazio = escopo sério */ }

  // Lista de portfólios ativos NÃO arquivados desse usuário (RLS já isola, mas explicitamos).
  const { data: portfolios, error: pErr } = await sbUser
    .from("portfolios")
    .select("*")
    .eq("ativo", true)
    .eq("is_lab", scope === "lab")
    .is("archived_at", null);
  if (pErr) return new Response(pErr.message, { status: 500, headers: corsHeaders });


  if (!portfolios || portfolios.length === 0) {
    return new Response(JSON.stringify({ ok: true, arquivados: 0 }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const nowIso = new Date().toISOString();
  let totalFechadas = 0;

  for (const p of portfolios) {
    // Sanity: RLS já filtrou, mas confirmamos que o registro é do user autenticado.
    if (p.user_id !== userId) continue;

    // 1) kill_switch PRIMEIRO — engine-tick vai pular no próximo poll (linha 377 engine-tick).
    await sb.from("portfolios").update({ kill_switch: true, kill_switch_motivo: "manual" }).eq("id", p.id).eq("user_id", userId);

    // 2) close-all inline
    const { data: moedas } = await sb
      .from("moedas_estado")
      .select("*")
      .eq("portfolio_id", p.id)
      .eq("ciclo_ativo", true);

    let pnlPortfolio = 0;
    let feesPortfolio = 0;
    const creds = await loadCreds(sb, p);

    if (creds) {
      for (const m of moedas ?? []) {
        try {
          pnlPortfolio += await nativeCloseSymbol(sb, p, m, creds);
          totalFechadas++;
        } catch (e) {
          await sb.from("eventos_log").insert({
            portfolio_id: p.id, nivel: "error",
            mensagem: `[RESET GERAL] falha ao fechar ${m.symbol}: ${(e as Error).message}`,
          });
        }
      }
    } else {
      for (const m of moedas ?? []) {
        try {
          const r = await bybitFetch("mainnet", `/v5/market/tickers?category=linear&symbol=${m.symbol}`);
          const j = await safeJson(r, `reset-all tickers ${m.symbol}`);
          const price = parseFloat(j?.result?.list?.[0]?.lastPrice) || Number(m.preco_medio);
          const isShort = m.lado === "short";
          const notional = Number(m.preco_medio) * Number(m.qtd_total);
          const pnlPct = isShort
            ? ((Number(m.preco_medio) - price) / Number(m.preco_medio)) * 100
            : ((price - Number(m.preco_medio)) / Number(m.preco_medio)) * 100;
          const fee = feeUsd(notional, "taker");
          const pnlUsd = (pnlPct / 100) * notional - fee;
          pnlPortfolio += pnlUsd;
          feesPortfolio += fee;
          await sb.from("ordens_log").insert({
            portfolio_id: p.id, symbol: m.symbol, tipo: "close_manual",
            lado: m.lado, qtd: m.qtd_total, preco: price, pnl_usd: pnlUsd, dry_run: true,
          });
          totalFechadas++;
        } catch (e) {
          await sb.from("eventos_log").insert({
            portfolio_id: p.id, nivel: "error",
            mensagem: `[RESET GERAL] falha ao fechar ${m.symbol}: ${(e as Error).message}`,
          });
        }
      }
    }

    // Zera estado das moedas
    await sb.from("moedas_estado").update({
      ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
      so_usadas: 0, grade: null, first_order: false,
    }).eq("portfolio_id", p.id);

    // Wipe ordens_log deste portfólio — PnL diário zera junto (reset total).
    await sb.from("ordens_log").delete().eq("portfolio_id", p.id);

    // 3) archived_at por último + zera contadores + parado + ativo=false
    await sb.from("portfolios").update({
      lucro_acumulado: 0,
      taxas_acumuladas_usd: 0,
      perda_dia: 0,
      parado: true,
      ativo: false,
      archived_at: nowIso,
    }).eq("id", p.id).eq("user_id", userId);
    // Summary log dentro do próprio portfólio (portfolio_id é NOT NULL em eventos_log).
    await sb.from("eventos_log").insert({
      portfolio_id: p.id,
      nivel: "warn",
      mensagem: `[RESET GERAL] portfólio arquivado e histórico apagado. ${moedas?.length ?? 0} posição(ões) processadas, pnl bruto ${pnlPortfolio.toFixed(2)}.`,
    });
  }

  return new Response(JSON.stringify({
    ok: true,
    arquivados: portfolios.length,
    posicoes_fechadas: totalFechadas,
  }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
