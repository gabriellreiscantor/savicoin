// Gráfico de velas por moeda com marcações do bot (leitura).
// Klines: Bybit v5 público (CORS aberto). Markers: ordens_log via realtime.
// Linguagem 100% humana em português.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  createSeriesMarkers,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type CandlestickData,
  type SeriesMarker,
  type IPriceLine,
} from "lightweight-charts";
import { HelpCircle, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Estrategia } from "@/lib/estrategias";

type Tf = "5" | "15" | "60";
const TF_LABELS: Record<Tf, string> = { "5": "5m", "15": "15m", "60": "1h" };
const MAX_CANDLES = 500;
const MAX_MARKERS = 100;

// Paleta semântica
const COLOR_LONG = "#2FBF71";   // verde = compra
const COLOR_SHORT = "#E5484D";  // vermelho = venda
const COLOR_GOLD = "#E3B34C";   // dourado = âncora da marca (PM)
const COLOR_PLAN = "#6B7180";   // cinza = plano futuro (próx. reforços)
const COLOR_NEUTRAL = "#8A8F9E";

type OrdemRow = {
  id: string;
  portfolio_id: string;
  symbol: string;
  tipo: string;
  lado: string | null;
  preco: number | null;
  pnl_usd: number | null;
  created_at: string;
};

type MoedaEstado = {
  id?: string;
  portfolio_id: string;
  symbol: string;
  lado: string | null;
  preco_medio: number | null;
  qtd_total: number | null;
  ciclo_ativo: boolean;
  so_usadas: number | null;
  grade: any[] | null;
};

type GradeLevel = { idx: number; trigger_pct: number; valor_usd: number; executado?: boolean };

type MarkerMeta = {
  tipo: string;
  lado: string | null;
  preco: number | null;
  pnl: number | null;
  at: string;
  reforcoN?: number;
};

const fmtUsd = (n: number, sign = true) => `${sign && n >= 0 ? "+" : ""}$${Math.abs(n).toFixed(2)}${!sign || n >= 0 ? "" : ""}`.replace("+$-", "-$");
const fmtSignedUsd = (n: number) => (n >= 0 ? `+$${n.toFixed(2)}` : `-$${Math.abs(n).toFixed(2)}`);
const fmtPct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
const fmtPrice = (n: number) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 6 });

function buildMarker(o: OrdemRow, reforcoN: number | undefined): { m: SeriesMarker<Time>; meta: MarkerMeta } | null {
  const time = Math.floor(new Date(o.created_at).getTime() / 1000) as Time;
  const isLong = (o.lado ?? "").toLowerCase() === "long";
  const meta: MarkerMeta = {
    tipo: o.tipo, lado: o.lado, preco: o.preco, pnl: o.pnl_usd, at: o.created_at,
    reforcoN,
  };
  switch (o.tipo) {
    case "base":
      return {
        m: {
          time,
          position: isLong ? "belowBar" : "aboveBar",
          color: isLong ? COLOR_LONG : COLOR_SHORT,
          shape: isLong ? "arrowUp" : "arrowDown",
          size: 1.5,
          text: isLong ? "COMPROU" : "VENDEU",
        }, meta,
      };
    case "safety":
      return {
        m: {
          time,
          position: isLong ? "belowBar" : "aboveBar",
          color: isLong ? COLOR_LONG : COLOR_SHORT,
          shape: isLong ? "arrowUp" : "arrowDown",
          size: 0.9,
          text: `REFORÇO +${reforcoN ?? "?"}`,
        }, meta,
      };
    case "tp":
      return {
        m: {
          time, position: "aboveBar", color: COLOR_LONG, shape: "circle", size: 1.2,
          text: o.pnl_usd != null ? `LUCRO ${fmtSignedUsd(o.pnl_usd)}` : "LUCRO",
        }, meta,
      };
    case "stop":
      return {
        m: {
          time, position: "belowBar", color: COLOR_SHORT, shape: "square", size: 1.2,
          text: o.pnl_usd != null ? `STOP ${fmtSignedUsd(o.pnl_usd)}` : "STOP",
        }, meta,
      };
    case "close_manual":
      return {
        m: {
          time, position: "aboveBar", color: COLOR_NEUTRAL, shape: "circle", size: 0.9,
          text: o.pnl_usd != null ? `FECHADO ${fmtSignedUsd(o.pnl_usd)}` : "FECHADO",
        }, meta,
      };
    default:
      return null;
  }
}

async function fetchKlines(symbol: string, interval: Tf): Promise<CandlestickData<Time>[]> {
  const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=${interval}&limit=${MAX_CANDLES}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`bybit kline ${r.status}`);
  const j = await r.json();
  const list: string[][] = j?.result?.list ?? [];
  const out: CandlestickData<Time>[] = list.map((k) => ({
    time: (Math.floor(Number(k[0]) / 1000)) as Time,
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
  }));
  out.sort((a, b) => (a.time as number) - (b.time as number));
  return out;
}

export function CandleChart({
  portfolioId,
  symbols,
  estMap,
  initialSymbol,
}: {
  portfolioId: string;
  symbols: string[];
  estMap: Map<string, Estrategia>;
  initialSymbol?: string;
}) {
  const [symbol, setSymbol] = useState(initialSymbol ?? symbols[0] ?? "");
  const [tf, setTf] = useState<Tf>("15");
  const [estado, setEstado] = useState<MoedaEstado | null>(null);
  const [estrategia, setEstrategia] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");
  const [lastPrice, setLastPrice] = useState<number | null>(null);
  const [lastClosed, setLastClosed] = useState<{ tipo: string; pnl: number | null; at: string } | null>(null);
  const [basePrice, setBasePrice] = useState<number | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [hoverMarker, setHoverMarker] = useState<{ x: number; y: number; meta: MarkerMeta } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersApiRef = useRef<ReturnType<typeof createSeriesMarkers<Time>> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const markersRef = useRef<Map<string, { m: SeriesMarker<Time>; meta: MarkerMeta }>>(new Map());

  useEffect(() => {
    if (!symbols.includes(symbol) && symbols.length > 0) setSymbol(symbols[0]);
  }, [symbols, symbol]);

  // Init chart
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: "#8A8F9E",
        fontFamily: "JetBrains Mono, ui-monospace, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "#151A26" },
        horzLines: { color: "#151A26" },
      },
      rightPriceScale: { borderColor: "#1C2230" },
      timeScale: { borderColor: "#1C2230", timeVisible: true, secondsVisible: false },
      crosshair: { mode: 1 },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: COLOR_LONG,
      downColor: COLOR_SHORT,
      wickUpColor: COLOR_LONG,
      wickDownColor: COLOR_SHORT,
      borderVisible: false,
    });
    chartRef.current = chart;
    seriesRef.current = series;
    markersApiRef.current = createSeriesMarkers<Time>(series, []);

    // Tooltip do marcador ao passar/tocar sobre uma vela próxima
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) { setHoverMarker(null); return; }
      const t = param.time as number;
      let best: { dt: number; meta: MarkerMeta } | null = null;
      for (const { m, meta } of markersRef.current.values()) {
        const dt = Math.abs((m.time as number) - t);
        if (best == null || dt < best.dt) best = { dt, meta };
      }
      // tolerância: 3 velas do timeframe atual
      const tolSec = 3 * 900; // aprox — usamos 15m como referência conservadora
      if (best && best.dt <= tolSec) {
        setHoverMarker({ x: param.point.x, y: param.point.y, meta: best.meta });
      } else {
        setHoverMarker(null);
      }
    });

    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersApiRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  // Fetch klines + markers + estado + base + reason
  useEffect(() => {
    if (!symbol || !portfolioId) return;
    let cancelled = false;
    setStatus("loading");
    markersRef.current = new Map();

    (async () => {
      try {
        const [candles, ordRes, meRes, cfgRes, snapRes] = await Promise.all([
          fetchKlines(symbol, tf),
          supabase
            .from("ordens_log")
            .select("id, portfolio_id, symbol, tipo, lado, preco, pnl_usd, created_at")
            .eq("portfolio_id", portfolioId)
            .eq("symbol", symbol)
            .order("created_at", { ascending: false })
            .limit(MAX_MARKERS),
          supabase
            .from("moedas_estado")
            .select("id, portfolio_id, symbol, lado, preco_medio, qtd_total, ciclo_ativo, so_usadas, grade")
            .eq("portfolio_id", portfolioId)
            .eq("symbol", symbol),
          supabase
            .from("moedas_config")
            .select("estrategia")
            .eq("portfolio_id", portfolioId)
            .eq("symbol", symbol)
            .maybeSingle(),
          supabase
            .from("tick_snapshot")
            .select("decisao")
            .eq("portfolio_id", portfolioId)
            .eq("symbol", symbol)
            .maybeSingle(),
        ]);
        if (cancelled) return;
        seriesRef.current?.setData(candles);
        chartRef.current?.timeScale().fitContent();
        const lp = candles.length ? candles[candles.length - 1].close : null;
        setLastPrice(lp);

        const rows = (ordRes.data ?? []) as OrdemRow[];
        // rows vem DESC — refaz ordem ASC para numerar reforços por lado sequencialmente.
        const rowsAsc = rows.slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
        const safetyCount: Record<string, number> = { long: 0, short: 0 };
        const built = new Map<string, { m: SeriesMarker<Time>; meta: MarkerMeta }>();
        for (const r of rowsAsc) {
          let n: number | undefined;
          const side = (r.lado ?? "").toLowerCase();
          if (r.tipo === "safety") {
            safetyCount[side] = (safetyCount[side] ?? 0) + 1;
            n = safetyCount[side];
          } else if (r.tipo === "base" || r.tipo === "tp" || r.tipo === "stop" || r.tipo === "close_manual") {
            // reset contadores no fechamento de ciclo
            if (r.tipo !== "base") safetyCount[side] = 0;
          }
          const b = buildMarker(r, n);
          if (b) built.set(r.id, b);
        }
        markersRef.current = built;
        applyMarkers();

        const closer = rows.find((r) => r.tipo === "tp" || r.tipo === "stop" || r.tipo === "close_manual");
        setLastClosed(closer ? { tipo: closer.tipo, pnl: closer.pnl_usd, at: closer.created_at } : null);

        const estados = ((meRes.data ?? []) as MoedaEstado[]);
        const estadoAtual = estados.find((m) => m.ciclo_ativo) ?? estados[0] ?? null;
        setEstado(estadoAtual);
        setEstrategia(((cfgRes.data as any)?.estrategia as string) ?? null);
        setReason(((snapRes.data as any)?.decisao as string) ?? null);

        // Base do ciclo atual (última ordem tipo=base do lado ativo)
        const me = estadoAtual;
        if (me?.ciclo_ativo && me.lado) {
          const b = rows.find((r) => r.tipo === "base" && (r.lado ?? "").toLowerCase() === me.lado!.toLowerCase());
          setBasePrice(b?.preco != null ? Number(b.preco) : (me.preco_medio != null ? Number(me.preco_medio) : null));
        } else {
          setBasePrice(null);
        }

        setStatus("ok");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => { cancelled = true; };
  }, [symbol, tf, portfolioId]);

  // Polling: atualiza última vela
  useEffect(() => {
    if (!symbol) return;
    const id = setInterval(async () => {
      try {
        const candles = await fetchKlines(symbol, tf);
        if (candles.length > 0 && seriesRef.current) {
          const tail = candles.slice(-3);
          for (const c of tail) seriesRef.current.update(c);
          setLastPrice(candles[candles.length - 1].close);
        }
      } catch { /* silent */ }
    }, 45_000);
    return () => clearInterval(id);
  }, [symbol, tf]);

  // Realtime: ordens_log + moedas_estado + tick_snapshot (reason)
  useEffect(() => {
    if (!portfolioId || !symbol) return;
    const ch = supabase
      .channel(`chart-ord-${portfolioId}-${symbol}`)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "ordens_log", filter: `portfolio_id=eq.${portfolioId}` },
        (p: any) => {
          const row = p.new as OrdemRow;
          if (!row || row.symbol !== symbol) return;
          // Recontar reforços por lado (linear no total de markers — ok até 100).
          const mmap = markersRef.current;
          mmap.set(row.id, buildMarker(row, undefined)!);
          const all: OrdemRow[] = [...mmap.entries()].map(([id, v]) => ({
            id, portfolio_id: portfolioId, symbol,
            tipo: v.meta.tipo, lado: v.meta.lado, preco: v.meta.preco, pnl_usd: v.meta.pnl,
            created_at: v.meta.at,
          })).sort((a, b) => a.created_at.localeCompare(b.created_at));
          const safetyCount: Record<string, number> = { long: 0, short: 0 };
          const rebuilt = new Map<string, { m: SeriesMarker<Time>; meta: MarkerMeta }>();
          for (const r of all) {
            let n: number | undefined;
            const side = (r.lado ?? "").toLowerCase();
            if (r.tipo === "safety") { safetyCount[side] = (safetyCount[side] ?? 0) + 1; n = safetyCount[side]; }
            else if (r.tipo !== "base") safetyCount[side] = 0;
            const b = buildMarker(r, n);
            if (b) rebuilt.set(r.id, b);
          }
          // limita MAX_MARKERS
          if (rebuilt.size > MAX_MARKERS) {
            const sorted = [...rebuilt.entries()].sort((a, b) => (b[1].m.time as number) - (a[1].m.time as number));
            markersRef.current = new Map(sorted.slice(0, MAX_MARKERS));
          } else {
            markersRef.current = rebuilt;
          }
          applyMarkers();
          if (row.tipo === "tp" || row.tipo === "stop" || row.tipo === "close_manual") {
            setLastClosed({ tipo: row.tipo, pnl: row.pnl_usd, at: row.created_at });
          }
        })
      .on("postgres_changes",
        { event: "UPDATE", schema: "public", table: "moedas_estado", filter: `portfolio_id=eq.${portfolioId}` },
        (p: any) => {
          const row = p.new as MoedaEstado;
          if (!row || row.symbol !== symbol) return;
          setEstado((prev) => {
            // Um símbolo pode ter duas linhas (hint long/short). Não deixe a linha
            // inativa sobrescrever a posição aberta — era isso que fazia o gráfico
            // abrir em "aguardando entrada" até alguma interação forçar refresh.
            if (!prev) return row;
            if (row.id && prev.id && row.id === prev.id) return row;
            if (row.ciclo_ativo) return row;
            if (!prev.ciclo_ativo) return row;
            return prev;
          });
        })
      .on("postgres_changes",
        { event: "*", schema: "public", table: "tick_snapshot", filter: `portfolio_id=eq.${portfolioId}` },
        (p: any) => {
          const row = p.new as any;
          if (!row || row.symbol !== symbol) return;
          if (typeof row.decisao === "string") setReason(row.decisao);
        })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [portfolioId, symbol]);

  // Linhas horizontais: PM, TP alvo e próximos reforços pendentes
  useEffect(() => {
    const s = seriesRef.current;
    if (!s) return;
    for (const l of priceLinesRef.current) s.removePriceLine(l);
    priceLinesRef.current = [];

    if (!estado?.ciclo_ativo || !estado?.preco_medio || !estado?.lado) return;
    const pm = Number(estado.preco_medio);
    const isLong = estado.lado.toLowerCase() === "long";

    priceLinesRef.current.push(
      s.createPriceLine({
        price: pm, color: COLOR_GOLD, lineStyle: LineStyle.Dashed, lineWidth: 1,
        axisLabelVisible: true, title: `PREÇO MÉDIO $${fmtPrice(pm)}`,
      }),
    );

    const est = estrategia ? estMap.get(estrategia) : null;
    if (est?.tp_pct) {
      const tp = isLong ? pm * (1 + est.tp_pct / 100) : pm * (1 - est.tp_pct / 100);
      priceLinesRef.current.push(
        s.createPriceLine({
          price: tp, color: COLOR_LONG, lineStyle: LineStyle.Dotted, lineWidth: 1,
          axisLabelVisible: true, title: `ALVO DE LUCRO $${fmtPrice(tp)}`,
        }),
      );
    }

    // Próximos reforços (grade não executada) — cinza pontilhado
    const grade = (estado.grade ?? []) as GradeLevel[];
    const base = basePrice ?? pm;
    const usadas = estado.so_usadas ?? 0;
    if (Array.isArray(grade) && base > 0) {
      const pending = grade.filter((g) => g && typeof g.trigger_pct === "number" && (g.idx ?? 0) > usadas).slice(0, 6);
      for (const g of pending) {
        const p = isLong ? base * (1 - g.trigger_pct / 100) : base * (1 + g.trigger_pct / 100);
        priceLinesRef.current.push(
          s.createPriceLine({
            price: p, color: COLOR_PLAN, lineStyle: LineStyle.Dotted, lineWidth: 1,
            axisLabelVisible: true, title: `PRÓX. REFORÇO +${g.idx} · $${fmtPrice(p)}`,
          }),
        );
      }
    }
  }, [estado, estrategia, estMap, basePrice]);

  function applyMarkers() {
    const arr = [...markersRef.current.values()]
      .map((v) => v.m)
      .sort((a, b) => (a.time as number) - (b.time as number));
    markersApiRef.current?.setMarkers(arr);
  }

  // Status da posição
  const posStatus = useMemo(() => {
    const open = !!(estado?.ciclo_ativo && estado?.preco_medio && estado?.lado);
    if (open) {
      const pm = Number(estado!.preco_medio);
      const qtd = Number(estado!.qtd_total ?? 0);
      const isLong = (estado!.lado ?? "").toLowerCase() === "long";
      const price = lastPrice ?? pm;
      const pnlPct = ((price - pm) / pm) * 100 * (isLong ? 1 : -1);
      const pnlUsd = qtd > 0 ? (isLong ? (price - pm) : (pm - price)) * qtd : null;
      const winning = pnlPct >= 0;
      return {
        state: "aberta" as const,
        label: isLong ? "COMPRADO" : "VENDIDO",
        emoji: isLong ? "🟢" : "🔴",
        color: winning ? COLOR_LONG : COLOR_SHORT,
        pnlPct, pnlUsd, price, pm,
      };
    }
    if (lastClosed) {
      const won = (lastClosed.pnl ?? 0) >= 0;
      const tipoLabel = lastClosed.tipo === "tp" ? "LUCRO" : lastClosed.tipo === "stop" ? "STOP" : "fechado";
      return {
        state: "fechada" as const,
        label: `último ciclo: ${tipoLabel}`,
        emoji: won ? "✓" : "✕",
        color: won ? COLOR_LONG : COLOR_SHORT,
        pnlPct: null, pnlUsd: lastClosed.pnl, price: null, pm: null,
      };
    }
    return {
      state: "vazia" as const, label: "aguardando entrada", emoji: "⏳",
      color: COLOR_NEUTRAL, pnlPct: null, pnlUsd: null, price: null, pm: null,
    };
  }, [estado, lastPrice, lastClosed]);

  return (
    <div className="rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] p-3 relative">
      {/* Linha 1: seletores + ajuda */}
      <div className="mb-2 flex items-center gap-2">
        <div className="flex flex-1 min-w-0 gap-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="Selecionar moeda">
          {symbols.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSymbol(s)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-mono transition-colors ${
                s === symbol
                  ? "border-[color:var(--accent-gold)] bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)]"
                  : "border-[color:var(--border)] text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 overflow-hidden rounded-[6px] border border-[color:var(--border)]">
          {(Object.keys(TF_LABELS) as Tf[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setTf(k)}
              className={`caps px-2 py-1 text-[10px] ${
                tf === k
                  ? "bg-[color:var(--accent-gold)] text-[color:var(--gold-ink)]"
                  : "text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
              }`}
            >
              {TF_LABELS[k]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowHelp(true)}
          className="shrink-0 rounded-full border border-[color:var(--border)] p-1 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
          aria-label="Legenda"
          title="O que os marcadores significam?"
        >
          <HelpCircle size={14} />
        </button>
      </div>

      {/* Linha 2: pill de status — full width no mobile, abaixo dos seletores */}
      <div
        className="mb-2 flex flex-wrap items-center gap-2 rounded-[8px] border px-2.5 py-1.5"
        style={{
          borderColor: posStatus.color,
          background: posStatus.state === "vazia" ? "transparent" : `${posStatus.color}14`,
        }}
      >
        <span className="text-[13px]">{posStatus.emoji}</span>
        <span className="caps text-[10.5px] font-semibold" style={{ color: posStatus.color }}>
          {posStatus.label}
        </span>
        {posStatus.pnlUsd != null && (
          <span className="tabular text-[13px] font-semibold" style={{ color: posStatus.color }}>
            {fmtSignedUsd(posStatus.pnlUsd)}
          </span>
        )}
        {posStatus.pnlPct != null && (
          <span className="tabular text-[11px]" style={{ color: posStatus.color, opacity: 0.85 }}>
            ({fmtPct(posStatus.pnlPct)})
          </span>
        )}
        {posStatus.state === "vazia" && reason && (
          <span className="text-[10.5px] text-[color:var(--fg-secondary)] truncate flex-1 min-w-0">
            · {reason}
          </span>
        )}
      </div>

      {posStatus.state === "aberta" && posStatus.pm != null && posStatus.price != null && (
        <div className="mb-2 flex flex-wrap items-center gap-3 text-[10px] text-[color:var(--fg-secondary)]">
          <span>preço médio <span className="tabular text-[color:var(--foreground)]">${fmtPrice(posStatus.pm)}</span></span>
          <span>preço agora <span className="tabular text-[color:var(--foreground)]">${fmtPrice(posStatus.price)}</span></span>
        </div>
      )}

      {/* Container do gráfico — responsivo */}
      <div ref={containerRef} className="w-full h-[max(260px,55vw)] md:h-[360px]" />

      {/* Tooltip do marcador */}
      {hoverMarker && (
        <div
          className="pointer-events-none absolute z-20 rounded-[6px] border border-[color:var(--border)] bg-[color:var(--card)] px-2 py-1.5 text-[10.5px] shadow-lg"
          style={{
            left: Math.max(8, Math.min(hoverMarker.x + 12, (containerRef.current?.clientWidth ?? 400) - 180)),
            top: Math.max(8, hoverMarker.y + 30),
            minWidth: 160,
          }}
        >
          <MarkerTooltip meta={hoverMarker.meta} />
        </div>
      )}

      {status === "loading" && (
        <div className="mt-2 text-center text-[10px] text-[color:var(--fg-secondary)]">carregando velas…</div>
      )}
      {status === "error" && (
        <div className="mt-2 text-center text-[10px] text-[color:var(--loss)]">
          falha ao buscar velas (Bybit público). Tente outro timeframe ou aguarde.
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[color:var(--fg-secondary)]">
        <LegendDot color={COLOR_LONG} label="comprou / lucro" />
        <LegendDot color={COLOR_SHORT} label="vendeu / stop" />
        <LegendDot color={COLOR_GOLD} label="preço médio" />
        <LegendDot color={COLOR_PLAN} label="próx. reforço" />
        <span className="ml-auto tabular">últimas {MAX_CANDLES} velas</span>
      </div>

      {showHelp && <HelpSheet onClose={() => setShowHelp(false)} />}
    </div>
  );
}

function MarkerTooltip({ meta }: { meta: MarkerMeta }) {
  const date = new Date(meta.at);
  const when = date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  let title = "";
  let sub = "";
  switch (meta.tipo) {
    case "base":
      title = meta.lado?.toLowerCase() === "long" ? "COMPROU (abertura)" : "VENDEU (abertura)";
      break;
    case "safety":
      title = `REFORÇO +${meta.reforcoN ?? "?"} ${meta.lado?.toLowerCase() === "long" ? "(compra)" : "(venda)"}`;
      break;
    case "tp":
      title = "LUCRO realizado";
      break;
    case "stop":
      title = "STOP acionado";
      break;
    case "close_manual":
      title = "Fechamento manual";
      break;
    default:
      title = meta.tipo;
  }
  if (meta.preco != null) sub = `a $${fmtPrice(meta.preco)}`;
  return (
    <div className="space-y-0.5">
      <div className="caps text-[9.5px] text-[color:var(--fg-secondary)]">{when}</div>
      <div className="text-[11px] font-semibold text-[color:var(--foreground)]">{title}</div>
      {sub && <div className="tabular text-[10.5px] text-[color:var(--fg-secondary)]">{sub}</div>}
      {meta.pnl != null && (
        <div className="tabular text-[11px] font-semibold" style={{ color: meta.pnl >= 0 ? COLOR_LONG : COLOR_SHORT }}>
          {fmtSignedUsd(meta.pnl)}
        </div>
      )}
    </div>
  );
}

function HelpSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full md:w-[420px] rounded-t-[14px] md:rounded-[14px] border border-[color:var(--border)] bg-[color:var(--card)] p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <span className="caps text-[11px]" style={{ letterSpacing: "0.15em" }}>legenda do gráfico</span>
          <button type="button" onClick={onClose} className="rounded p-1 text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]">
            <X size={16} />
          </button>
        </div>
        <ul className="space-y-2.5 text-[12px]">
          <HelpItem icon={<span style={{ color: COLOR_LONG }}>▲</span>} title="COMPROU" desc="o robô abriu uma posição de compra (aposta que o preço vai subir)." />
          <HelpItem icon={<span style={{ color: COLOR_SHORT }}>▼</span>} title="VENDEU" desc="o robô abriu uma posição de venda (aposta que o preço vai cair)." />
          <HelpItem icon={<span style={{ color: COLOR_LONG }}>▲</span>} title="REFORÇO +N" desc="o preço se moveu contra a posição e o robô reforçou — a seta pequena marca cada reforço." small />
          <HelpItem icon={<span style={{ color: COLOR_LONG }}>●</span>} title="LUCRO +$X" desc="o robô fechou a posição atingindo o alvo de lucro." />
          <HelpItem icon={<span style={{ color: COLOR_SHORT }}>■</span>} title="STOP −$X" desc="o robô acionou o stop de proteção — corta o prejuízo." />
          <HelpItem icon={<span style={{ color: COLOR_NEUTRAL }}>●</span>} title="FECHADO ±$X" desc="a posição foi fechada manualmente por você ou por reconciliação." />
          <HelpItem icon={<span style={{ color: COLOR_GOLD }}>––</span>} title="Linha PREÇO MÉDIO" desc="preço médio da posição atual. Se o preço volta pra cá, você fica no zero a zero." />
          <HelpItem icon={<span style={{ color: COLOR_LONG }}>·····</span>} title="Linha ALVO DE LUCRO" desc="onde o robô planeja fechar a posição no lucro." />
          <HelpItem icon={<span style={{ color: COLOR_PLAN }}>·····</span>} title="Linhas PRÓX. REFORÇO" desc="onde o robô comprará mais se o preço continuar se movendo contra — é o plano do bot." />
        </ul>
      </div>
    </div>
  );
}

function HelpItem({ icon, title, desc, small = false }: { icon: React.ReactNode; title: string; desc: string; small?: boolean }) {
  return (
    <li className="flex gap-2.5">
      <span className={`shrink-0 grid place-items-center w-6 ${small ? "text-[11px]" : "text-[14px]"} font-bold`}>{icon}</span>
      <div className="min-w-0">
        <div className="text-[12px] font-semibold text-[color:var(--foreground)]">{title}</div>
        <div className="text-[11px] leading-snug text-[color:var(--fg-secondary)]">{desc}</div>
      </div>
    </li>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}
