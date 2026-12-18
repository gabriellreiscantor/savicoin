// Execução Hyperliquid pelo adaptador do Savicoin. Ambiente isolado de validação.
import { fundingBlock, type Quote } from "./funding.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  type BybitCreds,
  type BybitEnv,
  bybitFetch,
  cancelAll,
  getOpenOrders,
  getOrderHistory,
  getPositionList,
  getLastClosedPnl, getCycleResult,
  getUserFunding,
  placeOrder,
  safeJson,
  setLeverage,
  setTradingStop,
  walletBalance,
} from "./bybit-client.ts";
import { classifyExecError, execRetryStats } from "./exec-errors.ts";
import { blocked, settlement } from "./risk.ts";


// Cadência do accrual de funding: 8h reais, persistido em moedas_estado.funding_last_at.
// O Map em memória anterior zerava a cada cold start da edge function → funding era
// logado (e debitado) a cada tick. Agora o gate vive no DB.
const FUNDING_INTERVAL_MS = 8 * 3600_000; // 8h

async function maybeAccrueFunding(sb: SB, portfolio: any, moeda: any, creds: BybitCreds) {
  const now = Date.now();
  const lastIso: string | null = moeda.funding_last_at ?? null;
  const last = lastIso ? new Date(lastIso).getTime() : 0;
  if (last > 0 && now - last < FUNDING_INTERVAL_MS) return;
  // Primeira execução da moeda: janela padrão de 8h para trás (não puxa histórico infinito).
  const since = last > 0 ? last : now - FUNDING_INTERVAL_MS;
  const nextIso = new Date(now).toISOString();
  // Escreve o marcador ANTES de chamar a HL — se falhar, não repete no próximo tick
  // (evita tempestade quando a API estiver lenta ou intermitente).
  await sb.from("moedas_estado").update({ funding_last_at: nextIso }).eq("id", moeda.id);
  try {
    const delta = await getUserFunding(creds, moeda.symbol, since);
    if (!Number.isFinite(delta) || Math.abs(delta) < 1e-6) return;
    moeda.lucro_moeda = Number(moeda.lucro_moeda ?? 0) + delta;
    await sb.from("moedas_estado").update({
      lucro_moeda: moeda.lucro_moeda,
    }).eq("id", moeda.id);
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id,
      nivel: "info",
      mensagem: `[FUNDING ${moeda.symbol}] ${delta >= 0 ? "recebido" : "pago"} ${delta.toFixed(4)} USDC (janela ${Math.round((now - since) / 3600_000)}h).`,
    });
  } catch (e: any) {
    console.warn(`[funding] ${moeda.symbol} falhou: ${String(e?.message ?? e).slice(0, 120)}`);
  }
}

type SB = ReturnType<typeof createClient>;
type GradeLevel = {
  idx: number; trigger_pct: number; valor_usd: number; executado: boolean;
  order_link_id?: string; price?: number;
};

// (constante HOSTS foi removida na migração pra Bitget — o adapter em bybit-client.ts
// resolve o host internamente. Mantido este comentário para não perder o marcador.)

export async function loadCreds(sb: SB, portfolio: any): Promise<BybitCreds | null> {
  // FAIL-CLOSED · SANDBOX: portfólio do LAB NUNCA envia ordem real, mesmo que
  // alguém anexe credencial e force execucao_modo no banco. Este é o único ponto
  // por onde engine-tick, reset-all, close-all, close-coin e hl-flatten obtêm
  // credencial — barrar aqui barra todos os caminhos de execução de uma vez.
  if (portfolio.is_lab === true || (portfolio.execucao_modo === "mainnet" && portfolio.dry_run !== false) ||
      !["mainnet","testnet"].includes(portfolio.execucao_modo) || !portfolio.user_id) return null;
  if (!portfolio.credential_id || portfolio.execucao_modo === "dry_run") return null;

  const { data, error } = await sb
    .from("exchange_credentials")
    .select("id,api_key,api_key_version,api_secret,api_passphrase,env,exchange,wallet_address")
    .eq("id", portfolio.credential_id).eq("user_id", portfolio.user_id)
    .maybeSingle();
  if (error || !data) return null;
  const d = data as any;
  // Hyperliquid é a exchange suportada. Qualquer coisa diferente cai em simulação.
  if (d.exchange && d.exchange !== "hyperliquid") {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `❌ credencial exchange=${d.exchange} não suportada (só Hyperliquid). Ordens bloqueadas — recadastre.`,
    });
    return null;
  }
  // Item 9 — hedge_mode + hyperliquid é incompatível (HL é one-way).
  if (portfolio.hedge_mode && d.exchange === "hyperliquid") {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `❌ hedge_mode ligado num portfólio Hyperliquid (one-way only). Ordens bloqueadas — desligue hedge ou recrie o portfólio.`,
    });
    return null;
  }
  // Escalado de warn→error: mismatch de env é bloqueio, não avisinho.
  if (d.env !== portfolio.execucao_modo) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `❌ credencial env=${d.env} não bate com portfólio execucao_modo=${portfolio.execucao_modo}. Ordens BLOQUEADAS — ajuste em Credenciais → Trocar credencial.`,
    });
    return null;
  }
  // Feature-flag global do executor Hyperliquid nativo.
  const { data: cfg } = await sb.from("internal_config").select("value").eq("key", "native_hl_enabled").maybeSingle();
  const nativeEnabled = String((cfg as any)?.value ?? "false").toLowerCase() === "true";
  if (!nativeEnabled) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: `native_hl_enabled=false → executor Hyperliquid pausado por flag global. Verifique o modo do portfólio.`,
    });
    return null;
  }
  // Mainnet exige criptografia v2 (defesa em profundidade).
  const version = Number(d.api_key_version ?? 1);
  if (portfolio.execucao_modo === "mainnet" && version < 2) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `❌ credencial mainnet ainda em plaintext (v1). Recadastre a credencial para regravar como v2 (AES-GCM). Ordens bloqueadas.`,
    });
    return null;
  }
  // Hyperliquid exige endereço EVM (dono da conta 0x…) e chave privada da API Wallet.
  if (!d.wallet_address || !d.api_key) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `❌ credencial Hyperliquid incompleta (falta endereço 0x… ou chave privada). Recadastre.`,
    });
    return null;
  }
  // Descriptografa a private key (apenas em memória, nunca logada, nunca cacheada em disco).
  let apiKeyPlain: string;
  try {
    const { decryptStoredKey, encryptV2 } = await import("./hl-crypto.ts");
    apiKeyPlain = await decryptStoredKey(String(d.api_key), version);
    // Migração silenciosa v1→v2 no primeiro uso (só em testnet — mainnet exige recadastro manual).
    if (version < 2 && portfolio.execucao_modo === "testnet") {
      try {
        const encrypted = await encryptV2(apiKeyPlain);
        await sb.from("exchange_credentials").update({ api_key: encrypted, api_key_version: 2 }).eq("id", d.id);
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "info",
          mensagem: `credencial ${String(d.id).slice(0, 8)} migrada v1→v2 (chave privada AES-GCM em repouso).`,
        });
      } catch { /* melhor esforço — próximo tick tenta de novo */ }
    }
  } catch (e: any) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `❌ falha ao descriptografar credencial (${String(e?.message ?? e).slice(0, 160)}). Ordens bloqueadas — verifique HL_ENCRYPTION_KEY.`,
    });
    return null;
  }
  const creds: BybitCreds = {
    api_key: apiKeyPlain,
    api_secret: d.api_secret ?? "",
    api_passphrase: d.api_passphrase ?? "",
    env: d.env as BybitEnv,
    wallet_address: d.wallet_address,
  };

  return creds;
}


// Auth/creds errors da Bybit → derrubam o portfólio pro dry_run (defeito global).
// Qualquer outro erro (símbolo delistado, geo-restrição, lotSize inválido, saldo
// insuficiente) → pausa SÓ a moeda, portfólio continua rodando as demais.
// Códigos retCode auth: 10003/10004/10005/10006/10007/10009 (sign, key, permission).
function isAuthError(err: unknown, retCode?: number): boolean {
  const authCodes = new Set([10003, 10004, 10005, 10006, 10007, 10009, 33004]);
  if (retCode != null && authCodes.has(retCode)) return true;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return /invalid api|signature|permission denied|api key|apikey/i.test(msg);
}

async function pauseCoin(sb: SB, portfolio: any, moeda: any, reason: string) {
  const msg = reason.slice(0, 300);
  await sb.from("moedas_estado").update({
    pausada: true,
    erro: `NATIVE_REJECT: ${msg}`,
    pausada_desde: new Date().toISOString(),
  }).eq("id", moeda.id);
  await sb.from("eventos_log").insert({
    portfolio_id: portfolio.id, nivel: "warn",
    mensagem: `[NATIVE ${moeda.symbol}] pausada · ${msg}. Demais moedas continuam operando.`,
  });
}

// ============================================================================
// ITEM 1 — Rejeição TRANSITÓRIA nunca destrói ciclo.
// Marca a moeda como "aguardando retry" preservando ciclo_ativo, lado,
// preco_medio, qtd_total, so_usadas e grade. Só depois de MAX_RETRY_STREAK
// ticks consecutivos falhando é que a moeda pausa — e AINDA assim sem zerar
// a grade (pausa é bloqueio de novas ordens, não reset de estado).
// ============================================================================
export const MAX_RETRY_STREAK = 5;

export async function markTransientRetry(
  sb: SB, portfolio: any, moeda: any, motivo: string,
): Promise<{ streak: number; paused: boolean }> {
  const streak = Number(moeda.native_retry_streak ?? 0) + 1;
  const msg = motivo.slice(0, 280);
  const paused = streak >= MAX_RETRY_STREAK;
  const patch: any = {
    native_retry_streak: streak,
    native_retry_motivo: msg,
    last_tick_at: new Date().toISOString(),
  };
  if (paused) {
    patch.pausada = true;
    patch.erro = `NATIVE_RETRY_ESGOTADO: ${msg}`;
    patch.pausada_desde = new Date().toISOString();
  }
  // NOTA: nenhum campo de ciclo (ciclo_ativo/lado/preco_medio/qtd_total/
  // so_usadas/grade) entra neste patch. Isso é intencional e é a correção raiz.
  await sb.from("moedas_estado").update(patch).eq("id", moeda.id);
  moeda.native_retry_streak = streak;
  await sb.from("eventos_log").insert({
    portfolio_id: portfolio.id,
    nivel: paused ? "error" : "warn",
    mensagem: paused
      ? `[NATIVE ${moeda.symbol}] ${streak} rejeições transitórias seguidas → moeda PAUSADA. Grade e camadas PRESERVADAS (${Number(moeda.so_usadas ?? 0)} SO usadas). Último erro: ${msg}`
      : `[NATIVE ${moeda.symbol}] rejeição transitória ${streak}/${MAX_RETRY_STREAK} — estado do ciclo intacto, retry no próximo tick. ${msg}`,
  });
  return { streak, paused };
}

export async function clearTransientRetry(sb: SB, moeda: any) {
  if (!Number(moeda.native_retry_streak ?? 0)) return;
  await sb.from("moedas_estado").update({
    native_retry_streak: 0, native_retry_motivo: null,
  }).eq("id", moeda.id);
  moeda.native_retry_streak = 0;
}

// Guard duro: NUNCA zerar grade/so_usadas enquanto existir posição viva na
// exchange. Se a posição existe, o ciclo existe.
export async function hasLivePosition(creds: BybitCreds, symbol: string, positionIdx: 0 | 1 | 2): Promise<number> {
  try {
    const pos = await getPositionByIdx(creds, symbol, positionIdx);
    const size = parseFloat(pos?.size ?? "0");
    return Number.isFinite(size) ? size : 0;
  } catch {
    // Sem leitura confiável → assume viva (fail-closed contra destruição de estado).
    return -1;
  }
}



async function panic(sb: SB, portfolio: any, symbol: string, err: unknown) {
  // NÃO rebaixa mais o portfólio pra dry_run em erro de auth pontual.
  // Motivo: portfólios sem filtro (ex.: "Sem Freio") tentavam abrir ordem a cada tick,
  // e qualquer erro transitório da Bitget forçava o usuário a re-ativar a API toda hora.
  // Agora: só pausa a moeda que deu o erro. O modo (testnet/mainnet) fica preservado.
  const msg = String(err instanceof Error ? err.message : err).slice(0, 300);

  // Encontra a moeda pelo symbol para pausar
  const { data: moeda } = await sb.from("moedas_estado")
    .select("id").eq("portfolio_id", portfolio.id).eq("symbol", symbol).limit(1).maybeSingle();
  if (moeda?.id) {
    await sb.from("moedas_estado").update({
      pausada: true,
      erro: `AUTH_ERROR: ${msg}`,
      pausada_desde: new Date().toISOString(),
    }).eq("id", moeda.id);
  }
  await sb.from("eventos_log").insert({
    portfolio_id: portfolio.id, nivel: "error",
    mensagem: `[NATIVE ${symbol}] erro de credencial pausou a moeda (portfólio segue em ${portfolio.execucao_modo}): ${msg}`,
  });
}

function bybitOk(res: any): boolean {
  return res && res.retCode === 0;
}

// ── Instruments info cache (público) ───────────────────────────────────────
// Cada símbolo tem qtyStep, minOrderQty, minNotional próprios (SHIB=100, DOGE=1, BTC=0.001…).
// Um round(x,6) genérico viola lotSize e a Bybit rejeita com 110017/110045.
type InstrInfo = { qtyStep: number; minOrderQty: number; minNotional: number };
const instrCache = new Map<string, { info: InstrInfo; ts: number }>();

export async function getInstrumentInfo(env: BybitEnv, symbol: string): Promise<InstrInfo | null> {
  const key = `${env}:${symbol}`;
  const cached = instrCache.get(key);
  if (cached && Date.now() - cached.ts < 6 * 3600_000) return cached.info;
  // Não engole erro de rede/HTTP aqui: se o proxy voltar 400/timeout, deixamos
  // o chamador tratar como falha transitória (skip do tick) em vez de pausar
  // a moeda como "símbolo não existe". Só devolvemos null quando a API
  // respondeu com sucesso e a lista veio vazia de verdade.
  const r = await bybitFetch(env, `/v5/market/instruments-info?category=linear&symbol=${symbol}`);
  if (!r.ok) throw new Error(`instruments-info ${env} ${symbol} HTTP ${r.status}`);
  const j = await safeJson(r, `instruments-info ${env} ${symbol}`);
  // retCode=-2 é sinal de "asset ausente do universe" — retorna null pro chamador
  // pausar a moeda com mensagem clara. Qualquer outro retCode !=0 é transitório.
  if (j?.retCode === -2) return null;
  if (j?.retCode !== undefined && j.retCode !== 0) {
    throw new Error(`instruments-info ${env} ${symbol} retCode=${j.retCode} ${j?.retMsg ?? ""}`);
  }
  const row = j?.result?.list?.[0];
  if (!row) return null;
  const info: InstrInfo = {
    qtyStep: parseFloat(row?.lotSizeFilter?.qtyStep ?? "0.001") || 0.001,
    minOrderQty: parseFloat(row?.lotSizeFilter?.minOrderQty ?? "0") || 0,
    minNotional: parseFloat(row?.lotSizeFilter?.minNotionalValue ?? "5") || 5,
  };
  instrCache.set(key, { info, ts: Date.now() });
  return info;
}

// Arredonda qty PARA BAIXO no step do símbolo. Formata com precisão suficiente
// pra representar o step (senão a Bybit ainda rejeita por casas decimais extras).
function roundQtyToStep(qty: number, step: number): string {
  if (!step || step <= 0) return qty.toFixed(3);
  const rounded = Math.floor(qty / step) * step;
  // decimais = número de casas do step (0.01→2, 100→0, 0.001→3).
  const decimals = step >= 1 ? 0 : Math.max(0, -Math.floor(Math.log10(step)));
  return rounded.toFixed(decimals);
}



// Hedge on Bybit: positionIdx 1=long, 2=short. One-way: positionIdx 0.
function pIdxFor(portfolio: any, side: "long" | "short"): 0 | 1 | 2 {
  return portfolio.hedge_mode ? (side === "short" ? 2 : 1) : 0;
}

async function getPositionByIdx(creds: BybitCreds, symbol: string, positionIdx: 0 | 1 | 2) {
  // Usa o client (shim Bitget) — devolve list em shape Bybit v5.
  const j = await getPositionList(creds, symbol);
  const list: any[] = j?.result?.list ?? [];
  return list.find((p) => Number(p.positionIdx) === positionIdx) ?? list[0] ?? null;
}



// Executa abertura nativa: market base + trading-stop + camadas PostOnly.
// Retorna true em sucesso; false se caiu no panic().
export async function nativeOpenCycle(
  sb: SB,
  portfolio: any,
  moeda: any,
  cfg: any,
  est: any,
  side: "long" | "short",
  first_usd: number,
  price: number,
  grade: GradeLevel[],
  creds: BybitCreds,
  quote: Quote,
): Promise<boolean> {
  const symbol: string = moeda.symbol;
  const isShort = side === "short";
  const positionIdx = pIdxFor(portfolio, side);
  const orderSide = isShort ? "Sell" : "Buy";
  const leverage = Math.max(1, Number(cfg?.alavancagem) || 1);
  const baseNotionalUsd = first_usd * leverage;

  // ITEM 4 — EMPILHAMENTO NA POSIÇÃO NETTED.
  // Na Hyperliquid a conta é netted: uma "base nova" num símbolo que já tem
  // posição viva NÃO abre ciclo — ela soma na mesma posição, enquanto o livro
  // local acha que começou do zero (foi assim que 8 bases viraram uma posição
  // única sem fechamento). Antes de abrir base, confirma que não há posição viva.
  const liveSize = await hasLivePosition(creds, symbol, positionIdx);
  if (liveSize !== 0) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "warn",
      mensagem: liveSize > 0
        ? `[NATIVE ${symbol}] base NÃO aberta · já existe posição viva na HL (size ${liveSize}). É continuação de ciclo — adoção/reconcile assume no próximo tick.`
        : `[NATIVE ${symbol}] base NÃO aberta · não foi possível ler a posição na HL (fail-closed contra empilhamento netted).`,
    });
    return false;
  }


  // Resolve qtyStep/minOrderQty/minNotional POR SÍMBOLO. Se a Bybit não
  // reconhecer o símbolo (SHIB delistado no linear, spot-only, etc.), pausa a moeda.
  let instr: InstrInfo | null;
  try {
    instr = await getInstrumentInfo(creds.env, symbol);
  } catch (e: any) {
    // Falha transitória do proxy/Bybit (400/timeout). NÃO pausa a moeda —
    // apenas pula esse tick; retenta na próxima passada do engine.
    console.warn(`[native] instruments-info transient fail ${symbol}: ${e?.message ?? e}`);
    return false;
  }
  if (!instr) {
    await pauseCoin(sb, portfolio, moeda,
      `${symbol} não está listado na Hyperliquid ${creds.env}. Troque o par (ex: SOLUSDT, BTCUSDT, ETHUSDT, ARBUSDT) ou promova o portfólio para mainnet, onde o universe é maior.`);
    return false;
  }
  const qtyBaseNum = baseNotionalUsd / price;
  const qtyBase = roundQtyToStep(qtyBaseNum, instr.qtyStep);
  // Guard-rails de lotSize/minNotional ANTES de mandar pra Bybit — erro claro no feed
  // em vez de rejeição críptica.
  if (parseFloat(qtyBase) < instr.minOrderQty) {
    const sugerido = Math.max(1, Math.ceil((instr.minOrderQty * price / leverage) * 1.05 * 100) / 100);
    await pauseCoin(sb, portfolio, moeda,
      `1ª ordem margem $${first_usd} × ${leverage}x = notional $${baseNotionalUsd.toFixed(2)} @ ${price} → qty ${qtyBase} < minOrderQty ${instr.minOrderQty}. Aumente para pelo menos $${sugerido.toFixed(2)}. [suggest_first_usd=${sugerido.toFixed(2)}]`);
    return false;
  }
  const notional = parseFloat(qtyBase) * price;
  if (notional < instr.minNotional) {
    const sugerido = Math.max(1, Math.ceil((instr.minNotional / leverage) * 1.05 * 100) / 100);
    await pauseCoin(sb, portfolio, moeda,
      `1ª ordem margem $${first_usd} × ${leverage}x = notional $${notional.toFixed(2)} < minNotional $${instr.minNotional}. Aumente para pelo menos $${sugerido.toFixed(2)}. [suggest_first_usd=${sugerido.toFixed(2)}]`);
    return false;
  }

  try {
    const levRes = await setLeverage(creds, { symbol, positionIdx, leverage });
    if (!bybitOk(levRes)) {
      const err = new Error(`leverage: ${levRes?.retMsg}`);
      const kind = classifyExecError(levRes?.retMsg, levRes?.retCode);
      if (kind === "auth" || isAuthError(err, levRes?.retCode)) { await panic(sb, portfolio, symbol, err); return false; }
      if (kind === "transient") {
        await markTransientRetry(sb, portfolio, moeda, `leverage ${leverage}x rejeitada (transitório): ${levRes?.retMsg}`);
        return false;
      }
      await pauseCoin(sb, portfolio, moeda, `leverage ${leverage}x rejeitada (retCode ${levRes?.retCode}): ${levRes?.retMsg}`);
      return false;
    }

    if (portfolio.funding_aware !== false && fundingBlock(quote,isShort)) return false;

    // 1) Market base
    const linkBase = `sav-${moeda.id}-b-${Date.now()}`;
    const openedAt = new Date().toISOString();
    const resBase = await placeOrder(creds, {
      symbol, side: orderSide, orderType: "Market",
      qty: qtyBase, positionIdx, orderLinkId: linkBase, timeInForce: "IOC",
    });
    if (!bybitOk(resBase)) {
      const err = new Error(`base: ${resBase?.retMsg}`);
      const kind = classifyExecError(resBase?.retMsg, resBase?.retCode);
      if (kind === "auth" || isAuthError(err, resBase?.retCode)) { await panic(sb, portfolio, symbol, err); return false; }
      if (kind === "transient") {
        // Janela post-only / rate-limit / 5xx: NÃO pausa, NÃO zera nada.
        await markTransientRetry(sb, portfolio, moeda, `base rejeitada (transitório, após ${execRetryStats.retries} retries acumulados): ${resBase?.retMsg}`);
        return false;
      }
      await pauseCoin(sb, portfolio, moeda, `Hyperliquid rejeitou base (retCode ${resBase?.retCode}): ${resBase?.retMsg}`);
      return false;
    }
    await clearTransientRetry(sb, moeda);


    const actual = (resBase.result as any)?._hl_status?.filled;
    const sizeFilled = Number(actual?.totalSz);
    if (!(sizeFilled > 0 && Number(actual?.avgPx) > 0)) throw Error("Base sem confirmação de execução");
    price = Number(actual.avgPx);
    // 2) TP nativo reduce-only
    const tpPct = Number(est.tp_pct) / 100;
    const tpPrice = isShort ? price * (1 - tpPct) : price * (1 + tpPct);
    const slPctPort = Number(portfolio.stop_loss_pct ?? 0) / 100;
    const slPrice = slPctPort > 0
      ? (isShort ? price * (1 + slPctPort) : price * (1 - slPctPort))
      : undefined;

    const resTs = await setTradingStop(creds, {
      symbol, positionIdx,
      takeProfit: tpPrice.toString(),
      stopLoss: slPrice ? slPrice.toString() : "0",
      tpTriggerBy: "LastPrice", slTriggerBy: "LastPrice",
    });
    if (!bybitOk(resTs)) {
      // A posição existe. Não aumentar exposição ou apagar o ciclo.
      await sb.from("moedas_estado").update({
        ciclo_ativo:true, ciclo_origem:"native", lado:side, preco_medio:price,
        qtd_total:sizeFilled, so_usadas:0, grade:[], ciclo_iniciado_em:openedAt, next_order:false,
      }).eq("id", moeda.id);
      const safety = { kill_switch:true, parado:true, kill_switch_motivo:"protecao_pendente" };
      Object.assign(portfolio, safety);
      await sb.from("portfolios").update(safety).eq("id", portfolio.id);
      await pauseCoin(sb, portfolio, moeda, "URGENTE: posição aberta sem TP/SL confirmado. Confira a corretora.");
      return false;
    }

    // 3) Camadas de safety PostOnly (respeitando qtyStep)
    for (const g of grade) {
      if (!moeda.next_order || blocked(portfolio) || sizeFilled < Number(qtyBase)) break;
      const trigger = isShort
        ? price * (1 + g.trigger_pct / 100)
        : price * (1 - g.trigger_pct / 100);
      const safetyNotionalUsd = g.valor_usd * leverage;
      const qtyNum = safetyNotionalUsd / trigger;
      const qty = roundQtyToStep(qtyNum, instr.qtyStep);
      if (parseFloat(qty) < instr.minOrderQty) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[NATIVE ${symbol}] SO ${g.idx} pulada · qty ${qty} < minOrderQty ${instr.minOrderQty}.`,
        });
        continue;
      }
      const link = `sav-${moeda.id}-s${g.idx}-${Date.now()}`;
      const resLim = await placeOrder(creds, {
        symbol, side: orderSide, orderType: "Limit",
        qty, price: trigger.toString(),
        positionIdx, orderLinkId: link, timeInForce: "PostOnly",
      });
      if (!bybitOk(resLim)) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[NATIVE ${symbol}] SO ${g.idx} não postada (${resLim?.retMsg}). Vai continuar sem essa camada.`,
        });
      } else {
        g.order_link_id = link;
        g.price = trigger;
      }
    }

    await sb.from("ordens_log").insert({
      portfolio_id: portfolio.id, symbol, tipo: "base",
      lado: side, qtd: sizeFilled, preco: price, dry_run: false,
      liquidity: "taker",
    });
    await sb.from("moedas_estado").update({
      ciclo_ativo: true, lado: side, preco_medio: price,
      qtd_total: sizeFilled, so_usadas: 0, grade,
      ciclo_iniciado_em: openedAt, stale_alerted: false,
      ciclo_origem: "native",
    }).eq("id", moeda.id);

    return true;
  } catch (err) {
    const kind = classifyExecError(err);
    if (kind === "auth" || isAuthError(err)) {
      await panic(sb, portfolio, symbol, err);
    } else if (kind === "transient") {
      // Transitório no meio da abertura: não pausa nem zera. Se a base entrou,
      // o adopt/reconcile do próximo tick reconstrói a grade a partir dela.
      await markTransientRetry(sb, portfolio, moeda, String(err instanceof Error ? err.message : err));
      return false;
    } else {
      await pauseCoin(sb, portfolio, moeda, String(err instanceof Error ? err.message : err));
    }
    // Só cancela ordens pendentes quando NÃO há posição viva (evita deixar
    // posição sem grade nem TP por causa de um erro de borda).
    const live = await hasLivePosition(creds, symbol, positionIdx);
    if (live === 0) { try { await cancelAll(creds, symbol); } catch { /* noop */ } }
    return false;
  }

}


// Reconcilia posição em ciclo ativo: detecta fills de safety, TP ou SL.
// Reancora TP/SL nativo no novo preço médio após fills, e reposta/mercadeia camadas
// que a Bybit rejeitou (PostOnly atravessando o book em queda rápida).
export async function nativeReconcile(
  sb: SB,
  portfolio: any,
  moeda: any,
  est: any,
  creds: BybitCreds,
  noAdd = false,
) {
  const symbol: string = moeda.symbol;
  const lado: "long" | "short" = moeda.lado === "short" ? "short" : "long";
  const isShort = lado === "short";
  const positionIdx = pIdxFor(portfolio, lado);
  const orderSide = isShort ? "Sell" : "Buy";

  try {
    // Conta vazia passa pela apuração dos fills. Lado divergente exige revisão.
    const pos = await getPositionByIdx(creds, symbol, positionIdx);
    if (pos && !portfolio.hedge_mode && (pos.side === "Sell" ? "short" : "long") !== lado)
      throw Error("Lado na corretora diverge do ciclo local");
    if (moeda.ciclo_ativo) await maybeAccrueFunding(sb, portfolio, moeda, creds);
    const size = parseFloat(pos?.size ?? "0");
    const avgPrice = parseFloat(pos?.avgPrice ?? "0");
    const leverage = Math.max(1, Number(pos?.leverage ?? 1) || 1);
    const localQty = Number(moeda.qtd_total ?? 0);
    const localAvg = Number(moeda.preco_medio ?? 0);

    // Reconcile-diff (para o painel SYNC do AO VIVO).
    // Compara size e avgPrice ANTES de sync-lo pro estado local.
    // Tolerância: HL arredonda avgPrice a ~5 sig figs → ruído de até ~0.15%
    // é cosmético (não é divergência real). qty precisa bater exato.
    let reconcileStatus: "synced" | "drift" = "synced";
    let reconcileNote: string | null = null;
    const AVG_TOL_PCT = 0.15; // 15 bps — cobre arredondamento da HL
    const QTY_TOL_ABS = 1e-6; // step mínimo de qty
    if (localQty > 0 && size > 0) {
      const qtyDelta = size - localQty;
      const avgPctDelta = localAvg > 0 ? ((avgPrice - localAvg) / localAvg) * 100 : 0;
      if (Math.abs(qtyDelta) > QTY_TOL_ABS || Math.abs(avgPctDelta) > AVG_TOL_PCT) {
        reconcileStatus = "drift";
        reconcileNote =
          `size HL=${size} vs local=${localQty} (Δ${qtyDelta.toFixed(6)})` +
          (avgPrice ? ` · avg HL=${avgPrice.toFixed(6)} vs local=${localAvg.toFixed(6)} (${avgPctDelta.toFixed(3)}%)` : "");
      }
    }


    // Ciclo fechou (TP ou SL nativo bateu).
    if (size === 0 && localQty > 0) {
      const cancel = await cancelAll(creds, symbol);
      if (!bybitOk(cancel)) throw Error("Cancelamento das camadas pendentes não confirmado. "+cancel.retMsg);
      const cicloStart = Date.parse(moeda.ciclo_iniciado_em);
      if (!Number.isFinite(cicloStart)) throw Error("Início de ciclo incerto");
      const cycle = await getCycleResult(creds, symbol, lado, cicloStart);
      if (!cycle) throw Error("Fechamento sem histórico confirmado. Aguardando conciliação.");
      const closedPnl = cycle.net;
      const tipo = closedPnl >= 0 ? "tp" : "stop";
      const saldo = settlement(portfolio,closedPnl,cycle.fees);
      const {error: logError} = await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo, lado, qtd: cycle.qty,
        preco: cycle.exit, pnl_usd: closedPnl, dry_run: creds.env !== "mainnet",
        liquidity: "taker",
      });
      if (logError) throw logError;
      const {error: saldoError} = await sb.from("portfolios").update(saldo).eq("id",portfolio.id);
      if (saldoError) throw saldoError;
      Object.assign(portfolio, saldo);
      const patch: any = {
        ciclo_ativo: false, lado: null, preco_medio: null, qtd_total: null, so_usadas: 0,
        grade: null,
        lucro_moeda: Number(moeda.lucro_moeda) + closedPnl,
      };
      if (tipo === "tp") { patch.ciclos = moeda.ciclos + 1; patch.recuperacao_ativa = false; }
      else { patch.stops = moeda.stops + 1; }
      await sb.from("moedas_estado").update(patch).eq("id", moeda.id);
      return;
    }

    const grade: GradeLevel[] = moeda.grade ?? [];
    let gradeMutated = false;

    // (A) Safety layer(s) fillaram → size cresceu. Reancora TP/SL no novo avgPrice.
    if (size > localQty + 1e-9) {
      const priceRef = avgPrice || Number(moeda.preco_medio);
      const filledLevels: GradeLevel[] = [];
      for (const g of grade) {
        if (!g.executado && g.price != null) {
          const cruzou = isShort ? priceRef >= g.price : priceRef <= g.price;
          if (cruzou) { g.executado = true; gradeMutated = true; filledLevels.push(g); }
        }
      }
      const soUsadas = grade.filter((g) => g.executado).length;
      await sb.from("moedas_estado").update({
        preco_medio: avgPrice, qtd_total: size, so_usadas: soUsadas, grade,
      }).eq("id", moeda.id);

      // SAVI-1 v2 · log de fills de safety com liquidity=maker (PostOnly filled).
      // Emergency fallbacks (repost como Market) são logados como taker no bloco (B) abaixo.
      for (const g of filledLevels) {
        await sb.from("ordens_log").insert({
          portfolio_id: portfolio.id, symbol, tipo: `so${g.idx}`,
          lado, qtd: g.valor_usd * leverage / (g.price ?? priceRef), preco: g.price ?? priceRef,
          dry_run: false, liquidity: "maker",
        });
      }


      // CRÍTICO: TP/SL nativos foram calculados sobre o preço médio ANTIGO.
      // Re-ancora agora, senão o TP fica inalcançável após a 1ª camada.
      const tpPct = Number(est?.tp_pct ?? 1.3) / 100;
      const tpPrice = isShort ? avgPrice * (1 - tpPct) : avgPrice * (1 + tpPct);
      const slPctPort = Number(portfolio.stop_loss_pct ?? 0) / 100;
      const slPrice = slPctPort > 0
        ? (isShort ? avgPrice * (1 + slPctPort) : avgPrice * (1 - slPctPort))
        : undefined;
      const resTs = await setTradingStop(creds, {
        symbol, positionIdx,
        takeProfit: tpPrice.toString(),
        stopLoss: slPrice ? slPrice.toString() : "0",
        tpTriggerBy: "LastPrice", slTriggerBy: "LastPrice",
      });
      if (!bybitOk(resTs)) {
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `[NATIVE ${symbol}] reancoragem TP/SL falhou (${resTs?.retMsg}). Vou tentar de novo no próximo tick.`,
        });
      }
    }

    // (B) Detecta camadas PostOnly Cancelled/Rejected (atravessaram o book).
    // Combina realtime + histórico recente. Repõe no preço original ou executa
    // a mercado se o mercado já passou do nível.
    const pendentes = grade.filter((g) => !g.executado && g.order_link_id && g.price != null);
    if (!noAdd && pendentes.length && !blocked(portfolio) && !moeda.pausada && moeda.next_order &&
        !portfolio.blockAdds) {
      const [openRes, histRes, tickRes] = await Promise.all([
        getOpenOrders(creds, symbol).catch(() => null),
        getOrderHistory(creds, symbol).catch(() => null),
        bybitFetch(creds.env, `/v5/market/tickers?category=linear&symbol=${symbol}&priceOnly=1`).then((r) => safeJson(r, `public tickers ${creds.env} ${symbol}`)).catch(() => null),
      ]);
      const openIds = new Set<string>(
        ((openRes?.result?.list ?? []) as any[]).map((o) => String(o.orderLinkId)).filter(Boolean),
      );
      const badStatus = new Set(["Cancelled", "Rejected", "Deactivated"]);
      const histBad = new Map<string, string>();
      for (const o of (histRes?.result?.list ?? []) as any[]) {
        if (o.orderLinkId && badStatus.has(String(o.orderStatus))) {
          histBad.set(String(o.orderLinkId), String(o.orderStatus));
        }
      }
      const lastPrice = parseFloat(tickRes?.result?.list?.[0]?.lastPrice ?? "0");

      for (const g of pendentes) {
        const linkId = g.order_link_id!;
        const stillOpen = openIds.has(linkId);
        const failed = histBad.get(linkId);
        if (stillOpen || !failed) continue;

        // Se o preço já atravessou o nível, executa a mercado (fallback);
        // caso contrário, reposta como PostOnly no preço original.
        const passou = lastPrice > 0 &&
          (isShort ? lastPrice > g.price! : lastPrice < g.price!);
        const instr = await getInstrumentInfo(creds.env, symbol);
        const qty = roundQtyToStep((g.valor_usd * leverage) / g.price!, instr?.qtyStep ?? 0.001);
        const newLink = `sav-${moeda.id}-s${g.idx}-r${Date.now()}`;

        const args = passou
          ? { symbol, side: orderSide as "Buy" | "Sell", orderType: "Market" as const,
              qty, positionIdx, orderLinkId: newLink, timeInForce: "IOC" as const }
          : { symbol, side: orderSide as "Buy" | "Sell", orderType: "Limit" as const,
              qty, price: g.price!.toString(), positionIdx,
              orderLinkId: newLink, timeInForce: "PostOnly" as const };

        const resRe = await placeOrder(creds, args);
        if (bybitOk(resRe)) {
          g.order_link_id = newLink;
          gradeMutated = true;
          await sb.from("eventos_log").insert({
            portfolio_id: portfolio.id, nivel: "info",
            mensagem: `[NATIVE ${symbol}] SO ${g.idx} ${failed} → reposta como ${passou ? "Market (fallback)" : "PostOnly"}.`,
          });
        } else {
          await sb.from("eventos_log").insert({
            portfolio_id: portfolio.id, nivel: "warn",
            mensagem: `[NATIVE ${symbol}] SO ${g.idx} ${failed} — retry falhou (${resRe?.retMsg}).`,
          });
        }
      }
    }

    if (gradeMutated) {
      await sb.from("moedas_estado").update({ grade }).eq("id", moeda.id);
    }

    // Marca o resultado da conferência (verde/âmbar no painel SYNC).
    // Streak: conta ticks seguidos em drift; ≥3 consecutivos → evento no feed
    // (throttle 1h para não poluir).
    const prevStreak = Number(moeda.reconcile_drift_streak ?? 0);
    const nextStreak = reconcileStatus === "drift" ? prevStreak + 1 : 0;
    const DRIFT_STREAK_ALERT = 3;
    const DRIFT_ALERT_COOLDOWN_MS = 60 * 60 * 1000;
    const prevLoggedAt = moeda.reconcile_drift_logged_at ? new Date(moeda.reconcile_drift_logged_at).getTime() : 0;
    const shouldLog = reconcileStatus === "drift"
      && nextStreak >= DRIFT_STREAK_ALERT
      && (Date.now() - prevLoggedAt) > DRIFT_ALERT_COOLDOWN_MS;
    let loggedAt: string | null = moeda.reconcile_drift_logged_at ?? null;
    if (shouldLog) {
      loggedAt = new Date().toISOString();
      await sb.from("eventos_log").insert({
        portfolio_id: portfolio.id, nivel: "warn",
        mensagem: `[SYNC ${symbol}/${lado}] divergência persistente há ${nextStreak} ticks · ${reconcileNote ?? "sem detalhe"}`,
      });
    }
    await sb.from("moedas_estado").update({
      reconcile_status: reconcileStatus,
      reconcile_note: reconcileNote,
      reconcile_checked_at: new Date().toISOString(),
      reconcile_drift_streak: nextStreak,
      reconcile_drift_logged_at: loggedAt,
    }).eq("id", moeda.id);
  } catch (err) {
    portfolio.blockAdds = true;
    if (isAuthError(err)) {
      await panic(sb, portfolio, symbol, err);
    } else {
      await pauseCoin(sb, portfolio, moeda, `reconcile falhou: ${String(err instanceof Error ? err.message : err)}`);
    }
  }
}


// ============================================================================
// V4 · A1 — Fecha símbolo no modo native: cancela limits e Market reduce-only
// nos DOIS positionIdx (hedge) ou no 0 (one-way). PnL vem do curRealisedPnl da Bybit.
// Retorna PnL total realizado neste fechamento.
// ============================================================================
// Fecha uma moeda no modo native (reduce-only market) E FAZ A CONTABILIDADE:
// mesma cadeia usada pelo hl-flatten (Fase A) — getLastClosedPnl com retry,
// insert em ordens_log com tipo configurável, update em lucro_acumulado +
// perda_dia (quando pnl<0). Fail-closed: se a exchange fecha mas a contábil
// falha, grava eventos_log 'error' e sinaliza divergência.
//
// `opts.tipo` diferencia a origem no livro ('flatten_guard' default;
// 'flatten_feed_morto', 'close_manual' etc). Callers NÃO devem escrever
// ordens_log nem lucro_acumulado com o valor retornado — essa função já fez.
// Mutação in-memory de portfolio.lucro_acumulado / .perda_dia mantém callers
// que releem esses campos coerentes no mesmo tick.
export async function nativeCloseSymbol(
  sb: SB,
  portfolio: any,
  moeda: any,
  creds: BybitCreds,
  opts?: { tipo?: string },
): Promise<number> {
  const symbol: string = moeda.symbol;
  const tipo = opts?.tipo ?? "flatten_guard";
  const dryRun = creds.env !== "mainnet";
  let realized = 0;
  try {
    // 1) Cancela todas as ordens pendentes (limits pré-postadas).
    const cancellation = await cancelAll(creds, symbol);
    if (!bybitOk(cancellation)) portfolio.closePending = true;
    // 2) Fecha cada lado com posição > 0.
    const idxs: (0 | 1 | 2)[] = portfolio.hedge_mode ? [1, 2] : [0];
    for (const idx of idxs) {
      const pos = await getPositionByIdx(creds, symbol, idx);
      const size = parseFloat(pos?.size ?? "0");
      if (size <= 0) { if (moeda.ciclo_ativo) portfolio.closePending = true; continue; }
      const posSide = String(pos?.side ?? "");
      const closeSide = posSide === "Buy" ? "Sell" : "Buy";
      // one-way: lado deriva da posição. hedge: idx 1=long, 2=short.
      const lado: "long" | "short" = portfolio.hedge_mode
        ? (idx === 1 ? "long" : "short")
        : (posSide === "Buy" ? "long" : "short");
      const entryPrice = parseFloat(pos?.avgPrice ?? pos?.entryPrice ?? "0");
      const cicloStart = Date.parse(moeda.ciclo_iniciado_em) || Date.now() - 60_000;

      const linkId = `sav-${moeda.id}-close-${idx}-${Date.now()}`;
      const res = await placeOrder(creds, {
        symbol, side: closeSide as "Buy" | "Sell", orderType: "Market",
        qty: size.toString(), positionIdx: idx,
        reduceOnly: true, timeInForce: "IOC", orderLinkId: linkId,
      });
      if (!bybitOk(res)) {
        portfolio.closePending = true;
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "error",
          mensagem: `[NATIVE ${symbol}] ${tipo} reduce-only FALHOU (idx ${idx}): ${res?.retMsg}. Posição PERMANECE aberta — intervenção manual necessária.`,
        });
        continue;
      }

      const remaining = await getPositionByIdx(creds, symbol, idx);
      if (remaining) throw Error("Fechamento parcial ou ainda não confirmado");
      // 2b) CONTABILIZAÇÃO — mesmo caminho do hl-flatten Fase A.
      let closedPnl: number | null = null;
      for (let i = 0; i < 2 && closedPnl == null; i++) {
        await new Promise((r) => setTimeout(r, i === 0 ? 800 : 1500));
        const p = await getLastClosedPnl(creds, symbol, lado, cicloStart);
        if (p != null) closedPnl = p;
      }
      const pnlUnknown = closedPnl == null;
      const pnl = closedPnl ?? 0;

      // exit price aproximado: pega markPrice pós-fill; senão avgPrice da posição.
      let exitPrice = entryPrice;
      try {
        const post = await getPositionByIdx(creds, symbol, idx);
        const mark = parseFloat(post?.markPrice ?? post?.lastPrice ?? "0");
        if (mark > 0) exitPrice = mark;
      } catch { /* best-effort */ }

      const { error: insErr } = await sb.from("ordens_log").insert({
        portfolio_id: portfolio.id, symbol, tipo,
        lado, qtd: size, preco: exitPrice,
        pnl_usd: pnlUnknown ? null : pnl, dry_run: dryRun,
        liquidity: "taker",
      });
      if (insErr) {
        portfolio.closePending = true;
        // FAIL-CLOSED contábil: exchange fechou mas livro não gravou.
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "error",
          mensagem: `[NATIVE ${symbol}] ${tipo} fechou na exchange (oid ${res?.result?.orderId ?? "?"}) mas INSERT ordens_log FALHOU (${insErr.message}). DIVERGÊNCIA CONTÁBIL — pnl ${pnl.toFixed(4)} USDT não registrado.`,
        });
        continue;
      }
      if (pnlUnknown) {
        portfolio.closePending = true;
        await sb.from("eventos_log").insert({
          portfolio_id: portfolio.id, nivel: "warn",
          mensagem: `${symbol}[${lado}]: ${tipo} fechou mas PnL não veio da HL (fills atrasados). Row gravada sem valor — será reconciliado no próximo ciclo.`,
        });
      }
      if (!pnlUnknown) {
        const novoLucro = Number(portfolio.lucro_acumulado ?? 0) + pnl;
        const patch: Record<string, unknown> = { lucro_acumulado: novoLucro };
        if (pnl < 0) {
          const novaPerdaDia = Number(portfolio.perda_dia ?? 0) + Math.abs(pnl);
          patch.perda_dia = novaPerdaDia;
          portfolio.perda_dia = novaPerdaDia;
        }
        const {error: writeError} = await sb.from("portfolios").update(patch).eq("id", portfolio.id);
        if (writeError) throw writeError;
        portfolio.lucro_acumulado = novoLucro;
        realized += pnl;
      }
    }
  } catch (err) {
    portfolio.closePending = true;
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `[NATIVE ${symbol}] nativeCloseSymbol falhou: ${String(err).slice(0, 200)}`,
    });
  }
  return realized;
}

// ============================================================================
// Não assumir controle de uma posição sem comprovação de origem.
export async function checkUntracked(sb:SB,p:any,coins:any[],creds:BybitCreds) {
  const tracked = new Set(coins.filter(m=>m.ciclo_ativo).map(m=>m.symbol));
  const seen = new Set<string>();
  for (const m of coins) {
    if (tracked.has(m.symbol) || seen.has(m.symbol)) continue;
    seen.add(m.symbol);
    const size = await hasLivePosition(creds,m.symbol,0);
    if (size !== 0) {
      p.blockAdds = true;
      await sb.from("eventos_log").insert({portfolio_id:p.id,nivel:"error",
        mensagem:m.symbol + (size>0 ? " · posição sem ciclo local. Confira a corretora." : " · não foi possível conferir a posição.")});
    }
  }
}

const equitySanityCache = new Map<string, number>();

export async function nativeEquityGuard(
  sb: SB,
  portfolio: any,
  moedas: any[],
  creds: BybitCreds,
  equityLocal: number | null,
  opts?: { openLegsCount?: number; missingPrice?: boolean },
): Promise<boolean> {
  const cut = Number(portfolio.equity_guard_cut_loss_usd ?? 0);
  if (!cut || cut <= 0) return false;
  if (portfolio.kill_switch) return false;
  try {
    // engine-tick faz o fail-closed ESCALONADO (retry + streak) antes de nos
    // chamar. Se ainda assim chegar sem equity, tratamos como no-op silencioso
    // (o próprio tick já está pulando este bloco quando missingPrice=true).
    if (equityLocal == null || !Number.isFinite(equityLocal) || opts?.missingPrice) {
      return false;
    }


    // Sanity opcional (1x por hora): loga divergência entre wallet HL e ledger local.
    try {
      const last = equitySanityCache.get(portfolio.id) ?? 0;
      if (Date.now() - last > 3600_000) {
        const wb = await walletBalance(creds);
        if (wb != null && Math.abs(wb - equityLocal) / Math.max(1, equityLocal) > 0.5) {
          await sb.from("eventos_log").insert({
            portfolio_id: portfolio.id, nivel: "info",
            mensagem: `[EQUITY SANITY] wallet HL $${wb.toFixed(2)} vs equity_local $${equityLocal.toFixed(2)} — divergência >50%. Provável: outros portfólios/posições manuais na mesma wallet. Guard segue usando equity_local (correto por portfólio).`,
          });
        }
        equitySanityCache.set(portfolio.id, Date.now());
      }
    } catch { /* sanity é best-effort */ }

    if (equityLocal > cut) return false;

    // DISPAROU. Fecha só moedas com ciclo ativo.
    const ativas = moedas.filter((m: any) => m.ciclo_ativo);
    const total = await guardedClose(sb,portfolio,ativas,creds,"equity_guard");
    if (portfolio.closePending) return true;
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `[EQUITY GUARD] equity_local ${equityLocal.toFixed(2)} <= cut ${cut.toFixed(2)}. Fechado tudo (${ativas.length} ${ativas.length === 1 ? "posição" : "posições"}, pnl ${total.toFixed(2)}), kill_switch ATIVADO.`,
    });
    equitySanityCache.delete(portfolio.id);
    return true;
  } catch (err) {
    await sb.from("eventos_log").insert({
      portfolio_id: portfolio.id, nivel: "error",
      mensagem: `[EQUITY GUARD] falha ao checar: ${String(err).slice(0, 200)}`,
    });
    // fail-closed em exceção também.
    return true;
  }
}

// Em caso de falha, mantém a linha para conciliação. Não zera o portfólio em lote.
export async function guardedClose(sb:SB,p:any,coins:any[],creds:BybitCreds,reason:string) {
  const stop = {kill_switch:true, parado:true, kill_switch_motivo:reason};
  Object.assign(p,stop);
  await sb.from("portfolios").update(stop).eq("id",p.id);
  let total = 0, pending = false;
  for (const m of coins) {
    p.closePending = false;
    try {
      total += await nativeCloseSymbol(sb,p,m,creds,{
        tipo:reason.startsWith("feed_morto") ? "flatten_feed_morto" : "flatten_guard",
      });
      if (p.closePending || await getPositionByIdx(creds,m.symbol,0)) throw Error("Confirmação pendente");
      const {error} = await sb.from("moedas_estado").update({
        ciclo_ativo:false,lado:null,preco_medio:null,qtd_total:null,so_usadas:0,
        grade:null,stale_alerted:false,last_tick_at:new Date().toISOString(),
      }).eq("id",m.id);
      if (error) throw error;
    } catch {
      pending = true;
      await sb.from("eventos_log").insert({portfolio_id:p.id,nivel:"error",
        mensagem:m.symbol+" · fechamento ou saldo pendente. Confira a posição e as ordens na corretora."});
    }
  }
  p.closePending = pending;
  if (pending) await sb.from("portfolios").update({kill_switch_motivo:"fechamento_pendente"}).eq("id",p.id);
  return total;
}
