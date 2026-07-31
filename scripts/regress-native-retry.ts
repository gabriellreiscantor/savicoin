// Regressão do executor native: rejeição transitória NÃO pode destruir ciclo.
// Rodar: deno run -A scripts/regress-native-retry.ts
//
// Cobre:
//  1. post-only no meio do ciclo → grade/so_usadas intactos, retry acontece
//  2. 5 rejeições consecutivas → moeda pausa, grade PRESERVADA
//  3. órfã com histórico → grade reconstruída com camadas corretas
//  4. órfã sem histórico → rebuild devolve null (caminho de fechamento)
//  5. nenhum patch escrito zera grade com posição viva

import { classifyExecError, withExecRetry } from "../supabase/functions/_shared/exec-errors.ts";
import {
  markTransientRetry,
  clearTransientRetry,
  rebuildCicloFromHistory,
  MAX_RETRY_STREAK,
} from "../supabase/functions/_shared/native-exec.ts";

const patches: any[] = [];
const eventos: any[] = [];

function fakeSb(ordens: any[] = []) {
  return {
    from(table: string) {
      const api: any = {
        _filters: {} as Record<string, unknown>,
        select() { return api; },
        eq() { return api; },
        order() { return api; },
        limit() { return Promise.resolve({ data: ordens }); },
        update(patch: any) { patches.push({ table, patch }); return { eq: () => Promise.resolve({}) }; },
        insert(row: any) { if (table === "eventos_log") eventos.push(row); return Promise.resolve({}); },
      };
      return api;
    },
  } as any;
}

let fails = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "  ok  " : " FAIL "} ${name}${extra ? " · " + extra : ""}`);
  if (!cond) fails++;
}

const POST_ONLY = "Only post-only orders allowed immediately after network upgrade";
const portfolio = { id: "p1", max_so_override: 5 };
const est = { camadas: 6, mult_volume: 1.6, mult_desvio: 1.2, desvio_pct: 1.5, tp_pct: 0.9 };
const cfg = { first_order_long_usd: 8, first_order_short_usd: 8 };

console.log("\n=== 0) classificação de erros ===");
check("post-only é transitório", classifyExecError(POST_ONLY) === "transient");
check("timeout é transitório", classifyExecError("request timed out") === "transient");
check("429 é transitório", classifyExecError("rate limit exceeded") === "transient");
check("assinatura inválida é auth", classifyExecError("invalid signature") === "auth");
check("erro desconhecido é fatal", classifyExecError("insufficient margin") === "fatal");

console.log("\n=== 0b) retry com backoff (sleep instantâneo) ===");
let tentativas = 0;
const res = await withExecRetry("placeOrder TEST", () => {
  tentativas++;
  return Promise.resolve(tentativas < 3 ? { retCode: -1, retMsg: POST_ONLY } : { retCode: 0, retMsg: "OK" });
}, () => Promise.resolve());
check("retentou até sucesso", tentativas === 3 && res.retCode === 0, `tentativas=${tentativas}`);

tentativas = 0;
await withExecRetry("placeOrder AUTH", () => {
  tentativas++;
  return Promise.resolve({ retCode: -1, retMsg: "invalid signature" });
}, () => Promise.resolve());
check("NÃO retenta erro de auth", tentativas === 1, `tentativas=${tentativas}`);

console.log("\n=== 1) post-only no meio do ciclo: estado sobrevive ===");
patches.length = 0; eventos.length = 0;
const moeda: any = {
  id: "m1", symbol: "SOLUSDT", ciclo_ativo: true, lado: "short",
  preco_medio: 72.497, qtd_total: 0.46, so_usadas: 2,
  grade: [{ idx: 1, executado: true }, { idx: 2, executado: true }, { idx: 3, executado: false }],
  native_retry_streak: 0,
};
const r1 = await markTransientRetry(fakeSb(), portfolio, moeda, POST_ONLY);
const p1 = patches.at(-1).patch;
check("streak = 1", r1.streak === 1 && !r1.paused);
check("não pausou", !("pausada" in p1));
check("grade NÃO tocada", !("grade" in p1) && !("so_usadas" in p1));
check("ciclo_ativo NÃO tocado", !("ciclo_ativo" in p1) && !("preco_medio" in p1));
check("logou warn", eventos.at(-1).nivel === "warn");

console.log("\n=== 2) 5 rejeições consecutivas: pausa, grade preservada ===");
for (let i = 2; i <= MAX_RETRY_STREAK; i++) await markTransientRetry(fakeSb(), portfolio, moeda, POST_ONLY);
const p5 = patches.at(-1).patch;
check(`streak = ${MAX_RETRY_STREAK}`, moeda.native_retry_streak === MAX_RETRY_STREAK);
check("moeda pausada", p5.pausada === true);
check("grade PRESERVADA na pausa", !("grade" in p5) && !("so_usadas" in p5));
check("evento error na escalada", eventos.at(-1).nivel === "error");

console.log("\n=== 2b) sucesso zera o streak ===");
patches.length = 0;
await clearTransientRetry(fakeSb(), moeda);
check("streak zerado", moeda.native_retry_streak === 0 && patches.at(-1).patch.native_retry_streak === 0);

console.log("\n=== 3) órfã COM histórico: grade reconstruída ===");
const nowIso = new Date().toISOString();
const hist = [
  { tipo: "so2", created_at: nowIso, lado: "short" },
  { tipo: "so1", created_at: nowIso, lado: "short" },
  { tipo: "base", created_at: "2026-07-28T10:00:00Z", lado: "short" },
  { tipo: "tp", created_at: "2026-07-27T10:00:00Z", lado: "short" },
  { tipo: "so1", created_at: "2026-07-27T09:00:00Z", lado: "short" },
];
const rb = await rebuildCicloFromHistory(fakeSb(hist), portfolio, moeda, cfg, est, "short", 72.497);
check("reconstruiu", rb !== null);
check("so_usadas = 2 (para no tp anterior)", rb?.soUsadas === 2, `got ${rb?.soUsadas}`);
check("grade remontada com 5 camadas de SO", rb?.grade.length === 5, `got ${rb?.grade.length}`);
check("camadas 1-2 marcadas executadas", rb!.grade.filter((g) => g.executado).length === 2);
check("triggers acima do avg no short", rb!.grade.every((g) => (g.price ?? 0) > 72.497));
check("ciclo_iniciado_em preservado", rb?.cicloIniciadoEm === "2026-07-28T10:00:00Z");

console.log("\n=== 4) órfã SEM histórico: rebuild = null (fecha, não adota) ===");
const rbNone = await rebuildCicloFromHistory(fakeSb([]), portfolio, moeda, cfg, est, "short", 72.497);
check("devolve null", rbNone === null);
const rbClosed = await rebuildCicloFromHistory(
  fakeSb([{ tipo: "tp", created_at: nowIso, lado: "short" }]), portfolio, moeda, cfg, est, "short", 72.497);
check("só fechamento no histórico → null", rbClosed === null);

console.log("\n=== 5) nenhum patch de retry zerou grade ===");
const destrutivos = patches.filter((p) =>
  p.table === "moedas_estado" && (p.patch.grade === null || p.patch.so_usadas === 0 && p.patch.ciclo_ativo === false));
check("zero patches destrutivos no caminho transitório", destrutivos.length === 0, `${destrutivos.length} encontrados`);

console.log(fails === 0 ? "\n✅ TODOS OS TESTES PASSARAM\n" : `\n❌ ${fails} FALHA(S)\n`);
if (fails) Deno.exit(1);
