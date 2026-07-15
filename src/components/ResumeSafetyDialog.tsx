// Análise pré-retomar: antes de reativar o portfólio, olha o mercado e as posições
// abertas pra dizer se é seguro voltar agora ou se dá pra levar mais uma facada.
//
// Verifica:
//  - Direção do BTC nos últimos 5min e 15min (mesmos limites do circuit breaker do motor)
//  - Volatilidade recente (amplitude média dos últimos candles)
//  - Cada posição aberta: PnL não realizado + quão perto do stop
//
// Não substitui análise humana — é um "olha, tá feio, tem certeza?"
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, TrendingDown, TrendingUp, Activity, X, Loader2 } from "lucide-react";
import { formatUsd, pnlColor } from "@/lib/modos";

// Mesmos limites do engine-tick (CIRCUIT_5M_DROP_PCT / CIRCUIT_15M_DROP_PCT).
const CIRCUIT_5M = 3;
const CIRCUIT_15M = 5;

type OpenPos = {
  symbol: string;
  lado: "long" | "short";
  preco_medio: number;
  qtd_total: number;
  so_usadas: number;
  stop_loss_pct: number; // ex 7
  alavancagem: number;
};

type MarketCtx = {
  btcChg5: number | null;
  btcChg15: number | null;
  ethChg5: number | null;
  atrPct: number | null; // amplitude % média dos últimos 5m candles
  circuitAtivo: null | { lado: "long" | "short"; motivo: string };
};

type PosCheck = {
  symbol: string;
  lado: "long" | "short";
  mark: number | null;
  unrealizedUsd: number | null;
  distStopPct: number | null; // 0 = tocando o stop; positivo = folga
  severity: "ok" | "atencao" | "risco";
};

async function fetchBitgetCandles(symbol: string, granularity: "5m" | "15m", limit = 20) {
  try {
    const r = await fetch(`https://api.bitget.com/api/v2/mix/market/candles?productType=USDT-FUTURES&symbol=${symbol}&granularity=${granularity}&limit=${limit}`);
    const j = await r.json();
    const rows: string[][] = j?.data ?? [];
    // Bitget: [ts, open, high, low, close, volume, quote] — mais antigos primeiro.
    return rows.map((c) => ({
      ts: parseInt(c[0]),
      open: parseFloat(c[1]),
      high: parseFloat(c[2]),
      low: parseFloat(c[3]),
      close: parseFloat(c[4]),
    })).filter((c) => Number.isFinite(c.close));
  } catch { return []; }
}

async function fetchBitgetPrice(symbol: string): Promise<number | null> {
  try {
    const r = await fetch(`https://api.bitget.com/api/v2/mix/market/ticker?productType=USDT-FUTURES&symbol=${symbol}`);
    const j = await r.json();
    const row = Array.isArray(j?.data) ? j.data[0] : j?.data;
    const px = parseFloat(row?.lastPr ?? "");
    return Number.isFinite(px) ? px : null;
  } catch { return null; }
}

async function loadMarket(): Promise<MarketCtx> {
  const [btc5, btc15, eth5] = await Promise.all([
    fetchBitgetCandles("BTCUSDT", "5m", 20),
    fetchBitgetCandles("BTCUSDT", "15m", 20),
    fetchBitgetCandles("ETHUSDT", "5m", 20),
  ]);
  const chg = (rows: { close: number }[]) => rows.length >= 2 ? ((rows[rows.length - 1].close - rows[rows.length - 2].close) / rows[rows.length - 2].close) * 100 : null;
  const btcChg5 = chg(btc5);
  const btcChg15 = chg(btc15);
  const ethChg5 = chg(eth5);
  // Amplitude % média dos últimos 10 candles 5m
  const recent = btc5.slice(-10);
  const atrPct = recent.length ? recent.reduce((s, c) => s + ((c.high - c.low) / c.close) * 100, 0) / recent.length : null;
  let circuitAtivo: MarketCtx["circuitAtivo"] = null;
  if (btcChg5 != null && -btcChg5 >= CIRCUIT_5M) circuitAtivo = { lado: "long", motivo: `BTC caiu ${(-btcChg5).toFixed(2)}% em 5min` };
  else if (btcChg15 != null && -btcChg15 >= CIRCUIT_15M) circuitAtivo = { lado: "long", motivo: `BTC caiu ${(-btcChg15).toFixed(2)}% em 15min` };
  else if (btcChg5 != null && btcChg5 >= CIRCUIT_5M) circuitAtivo = { lado: "short", motivo: `BTC subiu ${btcChg5.toFixed(2)}% em 5min` };
  else if (btcChg15 != null && btcChg15 >= CIRCUIT_15M) circuitAtivo = { lado: "short", motivo: `BTC subiu ${btcChg15.toFixed(2)}% em 15min` };
  return { btcChg5, btcChg15, ethChg5, atrPct, circuitAtivo };
}

async function checkPositions(positions: OpenPos[]): Promise<PosCheck[]> {
  return await Promise.all(positions.map(async (p) => {
    const mark = await fetchBitgetPrice(p.symbol);
    if (mark == null) return { symbol: p.symbol, lado: p.lado, mark: null, unrealizedUsd: null, distStopPct: null, severity: "atencao" as const };
    const notional = p.preco_medio * p.qtd_total;
    const alav = Math.max(1, p.alavancagem || 1);
    const isShort = p.lado === "short";
    const moveFav = isShort ? (p.preco_medio - mark) / p.preco_medio : (mark - p.preco_medio) / p.preco_medio;
    const unrealizedUsd = moveFav * notional * alav;
    // distStopPct: quantos pontos percentuais faltam até o stop disparar (moveContra = -moveFav).
    const moveContraPct = -moveFav * 100;
    const distStopPct = p.stop_loss_pct - moveContraPct;
    let severity: PosCheck["severity"] = "ok";
    if (distStopPct <= 1.5) severity = "risco";
    else if (distStopPct <= 3) severity = "atencao";
    return { symbol: p.symbol, lado: p.lado, mark, unrealizedUsd, distStopPct, severity };
  }));
}

type Verdict = { level: "ok" | "atencao" | "risco"; titulo: string; texto: string };
function computeVerdict(market: MarketCtx, checks: PosCheck[]): Verdict {
  if (market.circuitAtivo) return { level: "risco", titulo: "Circuit breaker ATIVO", texto: `${market.circuitAtivo.motivo}. O motor bloquearia a abertura do lado ${market.circuitAtivo.lado} agora mesmo se estivesse rodando. Melhor esperar.` };
  const worst = checks.reduce((w, c) => c.severity === "risco" || (c.severity === "atencao" && w !== "risco") ? c.severity : w, "ok" as PosCheck["severity"]);
  const nRisco = checks.filter((c) => c.severity === "risco").length;
  const nAtencao = checks.filter((c) => c.severity === "atencao").length;
  const nearThresh5 = market.btcChg5 != null && Math.abs(market.btcChg5) >= CIRCUIT_5M * 0.6;
  const highVol = market.atrPct != null && market.atrPct >= 0.8;
  if (worst === "risco" || nRisco > 0) return { level: "risco", titulo: "Risco alto de estopo imediato", texto: `${nRisco} posição(ões) a menos de 1,5% do stop. Retomar agora vai estopar quase certamente. Considere fechar tudo primeiro.` };
  if (worst === "atencao" || nAtencao > 0 || nearThresh5 || highVol) {
    const causa = [
      nAtencao > 0 ? `${nAtencao} posição(ões) próxima(s) do stop (1,5–3%)` : null,
      nearThresh5 ? `BTC já andou ${market.btcChg5?.toFixed(2)}% em 5min (≥60% do limite)` : null,
      highVol ? `volatilidade alta (${market.atrPct?.toFixed(2)}% de amplitude média)` : null,
    ].filter(Boolean).join("; ");
    return { level: "atencao", titulo: "Atenção — mercado agitado", texto: causa + ". Dá pra retomar, mas pode levar um estopo em minutos." };
  }
  return { level: "ok", titulo: "Aparenta seguro", texto: "Mercado calmo, posições com folga do stop. Retomar agora tem risco baixo — mas nada é garantia." };
}

export function ResumeSafetyDialog({
  open, onClose, onConfirm, onCloseAll, positions,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  onCloseAll: () => Promise<void> | void;
  positions: OpenPos[];
}) {
  const [market, setMarket] = useState<MarketCtx | null>(null);
  const [checks, setChecks] = useState<PosCheck[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<"" | "resume" | "close">("");

  useEffect(() => {
    if (!open) return;
    setLoading(true); setMarket(null); setChecks(null);
    (async () => {
      const [m, c] = await Promise.all([loadMarket(), checkPositions(positions)]);
      setMarket(m); setChecks(c); setLoading(false);
    })();
  }, [open, positions]);

  if (!open) return null;

  const verdict = market && checks ? computeVerdict(market, checks) : null;
  const banner =
    verdict?.level === "risco" ? { bg: "bg-[color:var(--loss)]/10", border: "border-[color:var(--loss)]/40", fg: "text-[color:var(--loss)]", Icon: AlertTriangle } :
    verdict?.level === "atencao" ? { bg: "bg-[color:var(--accent-gold)]/10", border: "border-[color:var(--accent-gold)]/40", fg: "text-[color:var(--accent-gold)]", Icon: AlertTriangle } :
    { bg: "bg-[color:var(--profit)]/10", border: "border-[color:var(--profit)]/40", fg: "text-[color:var(--profit)]", Icon: CheckCircle2 };
  const Icon = banner.Icon;

  async function handleResume() { setActing("resume"); try { await onConfirm(); } finally { setActing(""); } }
  async function handleCloseAll() { setActing("close"); try { await onCloseAll(); } finally { setActing(""); } }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[color:var(--border)] px-4 py-3">
          <h2 className="font-display text-base text-[color:var(--foreground)]">Retomar — análise do mercado</h2>
          <button onClick={onClose} className="text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"><X size={16} /></button>
        </div>

        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4">
          {loading && (
            <div className="flex items-center gap-2 rounded-xl bg-[color:var(--background)] p-4 text-sm text-[color:var(--fg-secondary)]">
              <Loader2 size={14} className="animate-spin" /> analisando mercado e posições…
            </div>
          )}

          {verdict && (
            <div className={`flex items-start gap-2.5 rounded-xl border ${banner.border} ${banner.bg} p-3`}>
              <Icon size={16} className={`mt-0.5 shrink-0 ${banner.fg}`} />
              <div>
                <div className={`text-sm font-medium ${banner.fg}`}>{verdict.titulo}</div>
                <p className="mt-0.5 text-[12px] leading-relaxed text-[color:var(--foreground)]/85">{verdict.texto}</p>
              </div>
            </div>
          )}

          {market && (
            <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-3">
              <div className="caps mb-2 text-[9px] text-[color:var(--fg-secondary)]">contexto de mercado</div>
              <div className="grid grid-cols-2 gap-2">
                <MarketStat label="BTC · 5min" value={market.btcChg5} suffix="%" threshold={CIRCUIT_5M} />
                <MarketStat label="BTC · 15min" value={market.btcChg15} suffix="%" threshold={CIRCUIT_15M} />
                <MarketStat label="ETH · 5min" value={market.ethChg5} suffix="%" threshold={CIRCUIT_5M} />
                <MarketStat label="Volatilidade" value={market.atrPct} suffix="%" threshold={1.2} icon="vol" />
              </div>
            </div>
          )}

          {checks && checks.length > 0 && (
            <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-3">
              <div className="caps mb-2 text-[9px] text-[color:var(--fg-secondary)]">posições abertas ({checks.length})</div>
              <div className="space-y-1.5">
                {checks.map((c) => {
                  const sevColor = c.severity === "risco" ? "text-[color:var(--loss)]" : c.severity === "atencao" ? "text-[color:var(--accent-gold)]" : "text-[color:var(--profit)]";
                  return (
                    <div key={c.symbol + c.lado} className="flex items-center justify-between rounded-lg bg-[color:var(--card)] px-2.5 py-2 text-[12px]">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-[color:var(--foreground)]">{c.symbol.replace("USDT", "")}</span>
                          <span className={`caps text-[9px] ${c.lado === "long" ? "text-[color:var(--info)]" : "text-[color:var(--accent-gold)]"}`}>{c.lado}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-[color:var(--fg-secondary)]">
                          {c.distStopPct != null ? `${c.distStopPct >= 0 ? "faltam" : "passou"} ${Math.abs(c.distStopPct).toFixed(2)}% pro stop` : "preço indisponível"}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className={`font-mono text-[12px] ${pnlColor(c.unrealizedUsd)}`}>{formatUsd(c.unrealizedUsd)}</div>
                        <div className={`caps text-[9px] ${sevColor}`}>{c.severity === "risco" ? "risco" : c.severity === "atencao" ? "atenção" : "ok"}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {checks && checks.length === 0 && !loading && (
            <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-3 text-[12px] text-[color:var(--fg-secondary)]">
              Sem posições abertas — retomar não vai estopar nada imediatamente. Só olha o mercado acima antes.
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-[color:var(--border)] bg-[color:var(--card)] p-3 sm:flex-row">
          <button
            onClick={onClose}
            disabled={!!acting}
            className="flex-1 rounded-[10px] border border-[color:var(--border)] py-2.5 text-[13px] text-[color:var(--fg-secondary)] transition hover:text-[color:var(--foreground)] disabled:opacity-50"
          >
            Cancelar
          </button>
          {checks && checks.length > 0 && (
            <button
              onClick={handleCloseAll}
              disabled={!!acting}
              className="flex-1 rounded-[10px] border border-[color:var(--loss)]/50 bg-[color:var(--loss)]/5 py-2.5 text-[13px] text-[color:var(--loss)] transition hover:bg-[color:var(--loss)]/10 disabled:opacity-50"
            >
              {acting === "close" ? <Loader2 size={12} className="mx-auto animate-spin" /> : "Fechar tudo primeiro"}
            </button>
          )}
          <button
            onClick={handleResume}
            disabled={!!acting || loading}
            className={`flex-1 rounded-[10px] py-2.5 text-[13px] font-medium transition disabled:opacity-50 ${
              verdict?.level === "risco"
                ? "bg-[color:var(--loss)]/15 text-[color:var(--loss)] hover:bg-[color:var(--loss)]/25"
                : "bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)] hover:bg-[color:var(--accent-gold-hover)]"
            }`}
          >
            {acting === "resume" ? <Loader2 size={12} className="mx-auto animate-spin" /> : verdict?.level === "risco" ? "Retomar mesmo assim" : "Retomar agora"}
          </button>
        </div>
      </div>
    </div>
  );
}

function MarketStat({ label, value, suffix, threshold, icon }: { label: string; value: number | null; suffix: string; threshold: number; icon?: "vol" }) {
  const v = value;
  const abs = v == null ? 0 : Math.abs(v);
  const near = abs >= threshold * 0.6 && abs < threshold;
  const over = abs >= threshold;
  const color = over ? "text-[color:var(--loss)]" : near ? "text-[color:var(--accent-gold)]" : "text-[color:var(--foreground)]";
  const Icon = icon === "vol" ? Activity : v != null && v > 0 ? TrendingUp : v != null && v < 0 ? TrendingDown : Activity;
  return (
    <div className="rounded-lg bg-[color:var(--card)] p-2">
      <div className="caps text-[9px] text-[color:var(--fg-secondary)]">{label}</div>
      <div className={`mt-0.5 flex items-center gap-1 text-sm ${color}`}>
        <Icon size={12} />
        {v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}${suffix}`}
      </div>
    </div>
  );
}
