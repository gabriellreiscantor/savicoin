// Classificação de erros do executor nativo (Hyperliquid).
// RAIZ do bug de 5 dias de paralisia: qualquer retCode!==0 era tratado como
// catástrofe e zerava ciclo_ativo/grade/so_usadas. Uma janela de 1-2 min da HL
// ("Only post-only orders allowed immediately after network upgrade") destruía
// o ciclo inteiro. Aqui separamos TRANSITÓRIO de CATASTRÓFICO.

export type ExecErrorKind = "transient" | "auth" | "fatal";

const TRANSIENT_PATTERNS: RegExp[] = [
  /only post-?only orders? (are )?allowed/i,   // janela pós network upgrade da HL
  /post-?only/i,
  /network upgrade/i,
  /timeout|timed out|etimedout/i,
  /rate ?limit|too many requests|\b429\b/i,
  /\b50[0234]\b|bad gateway|service unavailable|gateway timeout/i,
  /temporarily|try again|please retry|busy/i,
  /fetch failed|socket|econnreset|network error|connection (reset|refused|closed)/i,
  /nonce|internal error/i,
];

const AUTH_PATTERNS: RegExp[] = [
  /invalid api|api ?key|apikey|signature|unauthorized|permission denied|does not exist.*agent/i,
];

const AUTH_CODES = new Set([10003, 10004, 10005, 10006, 10007, 10009, 33004]);

export function classifyExecError(msg?: unknown, retCode?: number): ExecErrorKind {
  const text = String(msg instanceof Error ? msg.message : (msg ?? ""));
  if (retCode != null && AUTH_CODES.has(retCode)) return "auth";
  if (AUTH_PATTERNS.some((r) => r.test(text))) return "auth";
  if (TRANSIENT_PATTERNS.some((r) => r.test(text))) return "transient";
  return "fatal";
}

export function isTransientExecError(msg?: unknown, retCode?: number): boolean {
  return classifyExecError(msg, retCode) === "transient";
}

// Contador em memória só para telemetria (quantas vezes a janela post-only bateu).
export const execRetryStats = { postOnly: 0, transient: 0, retries: 0 };

export const RETRY_BACKOFF_MS = [2000, 5000, 10000];

// Executa `fn` (que devolve um objeto shape Bybit {retCode,retMsg}) com backoff
// enquanto o erro for transitório. Nunca retenta erro auth/fatal.
export async function withExecRetry<T extends { retCode?: number; retMsg?: string }>(
  label: string,
  fn: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  let res = await fn();
  for (let i = 0; i < RETRY_BACKOFF_MS.length; i++) {
    if (res?.retCode === 0) return res;
    if (classifyExecError(res?.retMsg, res?.retCode) !== "transient") return res;
    execRetryStats.transient++;
    execRetryStats.retries++;
    if (/post-?only/i.test(String(res?.retMsg ?? ""))) execRetryStats.postOnly++;
    console.warn(`[exec-retry] ${label} tentativa ${i + 1}/${RETRY_BACKOFF_MS.length} após transitório: ${String(res?.retMsg ?? "").slice(0, 160)}`);
    await sleep(RETRY_BACKOFF_MS[i]);
    res = await fn();
  }
  return res;
}
