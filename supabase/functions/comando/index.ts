// Executa comandos do painel: toggles, retomar portfólio, restart de moeda pausada.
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

  const body = await req.json();
  const { action, portfolio_id, symbol, value } = body;

  try {
    switch (action) {
      case "toggle_first_order":
      case "toggle_next_order": {
        const field = action === "toggle_first_order" ? "first_order" : "next_order";
        await sb.from("moedas_estado").update({ [field]: !!value })
          .eq("portfolio_id", portfolio_id).eq("symbol", symbol);
        break;
      }
      case "restart_moeda": {
        await sb.from("moedas_estado").update({ pausada: false, erro: null, first_order: true })
          .eq("portfolio_id", portfolio_id).eq("symbol", symbol);
        break;
      }
      case "restart_all_moedas": {
        await sb.from("moedas_estado").update({ pausada: false, erro: null, first_order: true })
          .eq("portfolio_id", portfolio_id);
        break;
      }
      case "retomar_portfolio": {
        await sb.from("portfolios").update({ parado: false, pausado_ate: null, kill_switch: false, kill_switch_motivo: null, feed_ok_streak: 0, missing_price_streak: 0 }).eq("id", portfolio_id);
        await sb.from("moedas_estado").update({ first_order: true, pausada: false, erro: null })
          .eq("portfolio_id", portfolio_id);
        break;
      }
      default:
        return new Response("Unknown action", { status: 400, headers: corsHeaders });
    }
    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
