// Isolated one-shot: puxa o PnL líquido dos fechamentos (tp/stop) que ficaram
// com pnl_usd=0 no ordens_log e atualiza ordens_log + portfolios.lucro_acumulado.
// NÃO abre nem fecha nada. Só leitura na Bitget + UPDATE no banco.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { loadCreds } from "../_shared/native-exec.ts";
import { getLastClosedPnl } from "../_shared/bybit-client.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: rows, error } = await sb
      .from("ordens_log")
      .select("id, portfolio_id, symbol, lado, tipo, pnl_usd, created_at")
      .in("tipo", ["tp", "stop"])
      .or("pnl_usd.is.null,pnl_usd.eq.0")
      .order("created_at", { ascending: true });
    if (error) throw error;

    const { data: portfolios } = await sb.from("portfolios").select("*").eq("ativo", true);
    const pMap = new Map<string, any>((portfolios ?? []).map((p: any) => [p.id, p]));

    const results: any[] = [];
    // Agrupa por (portfolio, symbol, lado) — só a última fechada da Bitget entra.
    const seen = new Set<string>();
    for (const r of rows ?? []) {
      const key = `${r.portfolio_id}|${r.symbol}|${r.lado}`;
      if (seen.has(key)) {
        results.push({ id: r.id, skipped: "duplicado_par_symbol_lado" });
        continue;
      }
      seen.add(key);

      const portfolio = pMap.get(r.portfolio_id);
      if (!portfolio) { results.push({ id: r.id, skipped: "portfolio_inativo" }); continue; }
      const creds = await loadCreds(sb as any, portfolio);
      if (!creds) { results.push({ id: r.id, skipped: "sem_credencial" }); continue; }

      const pnl = await getLastClosedPnl(creds, r.symbol, r.lado as "long" | "short");
      if (pnl == null) { results.push({ id: r.id, skipped: "sem_historico_bitget" }); continue; }

      const novoTipo = pnl >= 0 ? "tp" : "stop";
      // perda_dia só recebe débito se a ordem foi criada HOJE (dia_atual do
      // portfólio). Lançamentos retroativos não devem consumir a cota do dia
      // corrente — evita pausa por perda_maxima_dia por motivo falso.
      const ordemDia = String(r.created_at ?? "").slice(0, 10);
      const hitDia = ordemDia && ordemDia === String(portfolio.dia_atual ?? "").slice(0, 10);
      const debitaPerdaDia = pnl < 0 && hitDia;
      await sb.from("ordens_log").update({ pnl_usd: pnl, tipo: novoTipo }).eq("id", r.id);
      await sb.from("portfolios").update({
        lucro_acumulado: Number(portfolio.lucro_acumulado) + pnl,
        ...(debitaPerdaDia ? { perda_dia: Number(portfolio.perda_dia) + Math.abs(pnl) } : {}),
      }).eq("id", portfolio.id);
      portfolio.lucro_acumulado = Number(portfolio.lucro_acumulado) + pnl;
      if (debitaPerdaDia) portfolio.perda_dia = Number(portfolio.perda_dia) + Math.abs(pnl);


      results.push({ id: r.id, symbol: r.symbol, lado: r.lado, pnl_usd: pnl, novo_tipo: novoTipo });
    }

    return new Response(JSON.stringify({ ok: true, total: results.length, results }, null, 2), {
      headers: { ...CORS, "content-type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      status: 500,
      headers: { ...CORS, "content-type": "application/json" },
    });
  }
});
