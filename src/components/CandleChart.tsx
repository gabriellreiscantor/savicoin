// Gráfico de velas por moeda com marcações do bot (leitura).
// Klines: Bybit v5 público (CORS aberto). Markers: ordens_log via realtime.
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
import { supabase } from "@/integrations/supabase/client";
import type { Estrategia } from "@/lib/estrategias";

type Tf = "5" | "15" | "60";
const TF_LABELS: Record<Tf, string> = { "5": "5m", "15": "15m", "60": "1h" };
const TF_SEC: Record<Tf, number> = { "5": 300, "15": 900, "60": 3600 };
const MAX_CANDLES = 500;
const MAX_MARKERS = 100;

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
  portfolio_id: string;
  symbol: string;
  lado: string | null;
  preco_medio: number | null;
  qtd_total: number | null;
  ciclo_ativo: boolean;
};

function markerFor(o: OrdemRow): SeriesMarker<Time> | null {
  const time = Math.floor(new Date(o.created_at).getTime() / 1000) as Time;
  const isLong = (o.lado ?? "").toLowerCase() === "long";
  switch (o.tipo) {
    case "base":
      return {
        time,
        position: isLong ? "belowBar" : "aboveBar",
        color: "#E3B34C",
        shape: isLong ? "arrowUp" : "arrowDown",
        size: 1.4,
        text: `BASE ${isLong ? "L" : "S"}`,
      };
    case "safety":
      return {
        time,
        position: isLong ? "belowBar" : "aboveBar",
        color: "#B8892E",
        shape: isLong ? "arrowUp" : "arrowDown",
        size: 0.9,
        text: "SO",
      };
    case "tp":
      return {
        time,
        position: "aboveBar",
        color: "#2FBF71",
        shape: "circle",
        size: 1.1,
        text: o.pnl_usd != null ? `TP ${o.pnl_usd >= 0 ? "+" : ""}${o.pnl_usd.toFixed(2)}` : "TP",
      };
    case "stop":
      return {
        time,
        position: "belowBar",
        color: "#E5484D",
        shape: "square",
        size: 1.1,
        text: o.pnl_usd != null ? `STOP ${o.pnl_usd.toFixed(2)}` : "STOP",
      };
    case "close_manual":
      return {
        time,
        position: "aboveBar",
        color: "#8A8F9E",
        shape: "circle",
        size: 0.8,
        text: o.pnl_usd != null ? `X ${o.pnl_usd >= 0 ? "+" : ""}${o.pnl_usd.toFixed(2)}` : "X",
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
  // Bybit v5: retorna DESC, precisamos ASC.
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersApiRef = useRef<ReturnType<typeof createSeriesMarkers<Time>> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const markersRef = useRef<Map<string, SeriesMarker<Time>>>(new Map());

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
      upColor: "#2FBF71",
      downColor: "#E5484D",
      wickUpColor: "#2FBF71",
      wickDownColor: "#E5484D",
      borderVisible: false,
    });
    chartRef.current = chart;
    seriesRef.current = series;
    markersApiRef.current = createSeriesMarkers<Time>(series, []);
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersApiRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  // Fetch klines + markers + estado when symbol/tf/portfolio changes
  useEffect(() => {
    if (!symbol || !portfolioId) return;
    let cancelled = false;
    setStatus("loading");
    markersRef.current = new Map();

    (async () => {
      try {
        const [candles, ordRes, meRes, cfgRes] = await Promise.all([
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
            .select("portfolio_id, symbol, lado, preco_medio, qtd_total, ciclo_ativo")
            .eq("portfolio_id", portfolioId)
            .eq("symbol", symbol)
            .maybeSingle(),
          supabase
            .from("moedas_config")
            .select("estrategia")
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
        const mmap = new Map<string, SeriesMarker<Time>>();
        for (const r of rows) {
          const m = markerFor(r);
          if (m) mmap.set(r.id, m);
        }
        markersRef.current = mmap;
        applyMarkers();

        // Última ordem de fechamento (tp / stop / close_manual) — usada quando não há ciclo aberto.
        const closer = rows.find((r) => r.tipo === "tp" || r.tipo === "stop" || r.tipo === "close_manual");
        setLastClosed(closer ? { tipo: closer.tipo, pnl: closer.pnl_usd, at: closer.created_at } : null);

        setEstado((meRes.data as MoedaEstado) ?? null);
        setEstrategia(((cfgRes.data as any)?.estrategia as string) ?? null);
        setStatus("ok");
      } catch (e) {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [symbol, tf, portfolioId]);

  // Polling: atualiza última vela + a mais recente/nova
  useEffect(() => {
    if (!symbol) return;
    const id = setInterval(async () => {
      try {
        const candles = await fetchKlines(symbol, tf);
        if (candles.length > 0 && seriesRef.current) {
          // Atualiza somente as últimas ~3 velas p/ evitar rescroll.
          const tail = candles.slice(-3);
          for (const c of tail) seriesRef.current.update(c);
          setLastPrice(candles[candles.length - 1].close);
        }
      } catch { /* silent */ }
    }, 45_000);
    return () => clearInterval(id);
  }, [symbol, tf]);

  // Realtime: novos ordens_log
  useEffect(() => {
    if (!portfolioId || !symbol) return;
    const ch = supabase
      .channel(`chart-ord-${portfolioId}-${symbol}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "ordens_log",
          filter: `portfolio_id=eq.${portfolioId}`,
        },
        (p: any) => {
          const row = p.new as OrdemRow;
          if (!row || row.symbol !== symbol) return;
          const m = markerFor(row);
          if (!m) return;
          const mmap = markersRef.current;
          mmap.set(row.id, m);
          // limita a MAX_MARKERS mais recentes por tempo
          if (mmap.size > MAX_MARKERS) {
            const sorted = [...mmap.entries()].sort(
              (a, b) => (b[1].time as number) - (a[1].time as number),
            );
            markersRef.current = new Map(sorted.slice(0, MAX_MARKERS));
          }
          applyMarkers();
          if (row.tipo === "tp" || row.tipo === "stop" || row.tipo === "close_manual") {
            setLastClosed({ tipo: row.tipo, pnl: row.pnl_usd, at: row.created_at });
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "moedas_estado",
          filter: `portfolio_id=eq.${portfolioId}`,
        },
        (p: any) => {
          const row = p.new as MoedaEstado;
          if (!row || row.symbol !== symbol) return;
          setEstado(row);
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [portfolioId, symbol]);

  // Linhas horizontais: preço médio + TP alvo
  useEffect(() => {
    const s = seriesRef.current;
    if (!s) return;
    for (const l of priceLinesRef.current) s.removePriceLine(l);
    priceLinesRef.current = [];

    if (!estado?.ciclo_ativo || !estado?.preco_medio || !estado?.lado) return;
    const pm = estado.preco_medio;
    const isLong = estado.lado.toLowerCase() === "long";

    priceLinesRef.current.push(
      s.createPriceLine({
        price: pm,
        color: "#E3B34C",
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: true,
        title: "PM",
      }),
    );

    const est = estrategia ? estMap.get(estrategia) : null;
    if (est?.tp_pct) {
      const tp = isLong ? pm * (1 + est.tp_pct / 100) : pm * (1 - est.tp_pct / 100);
      priceLinesRef.current.push(
        s.createPriceLine({
          price: tp,
          color: "#2FBF71",
          lineStyle: LineStyle.Dotted,
          lineWidth: 1,
          axisLabelVisible: true,
          title: "TP",
        }),
      );
    }
  }, [estado, estrategia, estMap]);

  function applyMarkers() {
    const arr = [...markersRef.current.values()].sort(
      (a, b) => (a.time as number) - (b.time as number),
    );
    markersApiRef.current?.setMarkers(arr);
  }

  const sideBadge = useMemo(() => {
    if (!estado?.ciclo_ativo) return { label: "sem posição", color: "var(--fg-secondary)" };
    const l = (estado.lado ?? "").toLowerCase();
    return l === "long"
      ? { label: "LONG aberta", color: "#2FBF71" }
      : { label: "SHORT aberta", color: "#E5484D" };
  }, [estado]);

  return (
    <div className="rounded-[10px] border border-[color:var(--border)] bg-[color:var(--card)] p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <select
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="rounded-[6px] border border-[color:var(--border)] bg-[color:var(--surface-muted)] px-2 py-1 text-[11px] font-mono"
        >
          {symbols.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <div className="flex overflow-hidden rounded-[6px] border border-[color:var(--border)]">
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
        <span
          className="caps ml-auto text-[10px]"
          style={{ color: sideBadge.color }}
        >
          {sideBadge.label}
          {estado?.preco_medio ? ` · PM ${estado.preco_medio}` : ""}
        </span>
      </div>
      <div ref={containerRef} className="h-[360px] w-full" />
      {status === "loading" && (
        <div className="mt-2 text-center text-[10px] text-[color:var(--fg-secondary)]">carregando velas…</div>
      )}
      {status === "error" && (
        <div className="mt-2 text-center text-[10px] text-[color:var(--loss)]">
          falha ao buscar velas (Bybit público). Tente outro timeframe ou aguarde.
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-[color:var(--fg-secondary)]">
        <LegendDot color="#E3B34C" label="base ↑↓" />
        <LegendDot color="#B8892E" label="safety" />
        <LegendDot color="#2FBF71" label="tp" />
        <LegendDot color="#E5484D" label="stop" />
        <span className="ml-auto">últimas {MAX_CANDLES} velas · {MAX_MARKERS} eventos</span>
      </div>
    </div>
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
