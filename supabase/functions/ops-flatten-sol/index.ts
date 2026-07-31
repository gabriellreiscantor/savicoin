// TEMPORÁRIA — intervenção manual única: fecha SOLUSDT do portfólio testnet
// 538e4ba3 pelo caminho novo (nativeCloseSymbol, com contabilidade).
// Alvo HARDCODED + guard de testnet. Deve ser deletada logo após o uso.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadCreds, nativeCloseSymbol } from "../_shared/native-exec.ts";

const PID = "538e4ba3-1a48-462d-9cff-b641057d2c09";
const SYMBOL = "SOLUSDT";
const CORS = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: p } = await sb.from("portfolios").select("*").eq("id", PID).maybeSingle();
    if (!p) return new Response(JSON.stringify({ error: "portfólio não encontrado" }), { status: 404, headers: CORS });
    if (p.execucao_modo !== "testnet") {
      return new Response(JSON.stringify({ error: `bloqueado: execucao_modo=${p.execucao_modo}` }), { status: 400, headers: CORS });
    }
    const creds = await loadCreds(sb, p);
    if (!creds) return new Response(JSON.stringify({ error: "credencial não carregou" }), { status: 400, headers: CORS });
    if (creds.env !== "testnet") return new Response(JSON.stringify({ error: `bloqueado em ${creds.env}` }), { status: 400, headers: CORS });

    const { data: rows } = await sb.from("moedas_estado").select("*")
      .eq("portfolio_id", PID).eq("symbol", SYMBOL).order("ciclo_ativo", { ascending: false });
    const m = (rows ?? [])[0];
    if (!m) return new Response(JSON.stringify({ error: "moeda não encontrada" }), { status: 404, headers: CORS });
    if (!m.ciclo_ativo) return new Response(JSON.stringify({ ok: true, note: "sem ciclo ativo" }), { headers: CORS });

    const pnl = await nativeCloseSymbol(sb, p, m, creds, { tipo: "flatten_manual" });

    await sb.from("moedas_estado").update({
      ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null,
      so_usadas: 0, grade: null, first_order: true, next_order: true,
      reconcile_status: null, reconcile_note: null, reconcile_drift_streak: 0,
      ciclo_iniciado_em: null, ciclo_origem: null, funding_last_at: null,
      trailing_armed: false, trailing_peak: null, trailing_alvo: null,
      native_retry_streak: 0, native_retry_motivo: null, stale_alerted: false,
      lucro_moeda: Number(m.lucro_moeda ?? 0) + Number(pnl ?? 0),
    }).eq("portfolio_id", PID).eq("symbol", SYMBOL);

    return new Response(JSON.stringify({ ok: true, pnl }, null, 2), { headers: CORS });
  } catch (e: any) {
    return new Response(JSON.stringify({ ok: false, error: String(e?.message ?? e) }), { status: 500, headers: CORS });
  }
});
