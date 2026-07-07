// Componentes visuais compartilhados: PulseRing, Sparkline, HoldToFire, Countup.
import { useEffect, useRef, useState } from "react";

export function EnginePulse({ lastTickAt }: { lastTickAt: number | null }) {
  const [now, setNow] = useState(Date.now());
  const [pulseKey, setPulseKey] = useState(0);
  const prevTick = useRef<number | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (lastTickAt && lastTickAt !== prevTick.current) {
      prevTick.current = lastTickAt;
      setPulseKey((k) => k + 1);
    }
  }, [lastTickAt]);

  const secsAgo = lastTickAt ? Math.max(0, Math.floor((now - lastTickAt) / 1000)) : null;
  const stale = secsAgo == null || secsAgo > 180;
  const color = stale ? "var(--accent-gold)" : "var(--accent-gold)";
  const label = stale ? "Motor sem sinal" : "Motor ativo";
  const timeText = secsAgo == null ? "—" : secsAgo < 60 ? `${secsAgo}s` : `${Math.floor(secsAgo / 60)}m ${secsAgo % 60}s`;

  return (
    <div className="flex items-center gap-3">
      <div className="relative h-14 w-14">
        <svg key={pulseKey} viewBox="0 0 56 56" className={`absolute inset-0 h-full w-full ${!stale ? "ring-pulse" : ""}`}>
          <circle cx="28" cy="28" r="24" fill="none" stroke={color} strokeWidth="1.5" opacity="0.35" />
        </svg>
        <svg viewBox="0 0 56 56" className={`absolute inset-0 h-full w-full ${!stale ? "ring-orbit" : ""}`}>
          <circle cx="28" cy="28" r="24" fill="none" stroke={color} strokeWidth="1.5"
            strokeDasharray="38 200" strokeLinecap="round" />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <div className={`h-1.5 w-1.5 rounded-full ${!stale ? "gold-glow" : ""}`} style={{ background: color }} />
        </div>
      </div>
      <div className="leading-tight">
        <div className="caps text-[11px]" style={{ color: stale ? "var(--accent-gold)" : "var(--foreground)" }}>{label}</div>
        <div className="caps text-[10px] text-[color:var(--fg-secondary)]">último tick há {timeText}</div>
      </div>
    </div>
  );
}

export function Sparkline({ data, color = "var(--accent-gold)", width = 120, height = 32, animate = true }:
  { data: number[]; color?: string; width?: number; height?: number; animate?: boolean }) {
  if (!data || data.length < 2) return <svg width={width} height={height} />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const step = width / (data.length - 1);
  const points = data.map((v, i) => `${(i * step).toFixed(1)},${(height - ((v - min) / range) * height).toFixed(1)}`).join(" ");
  const path = "M " + points.replace(/ /g, " L ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible">
      <path d={path} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
        className={animate ? "draw-once" : ""} style={{ ["--dash-len" as any]: 2000 }} />
    </svg>
  );
}

export function LayerBars({ used, total }: { used: number; total: number }) {
  const t = Math.max(total, 1);
  return (
    <div className="flex items-end gap-1">
      {Array.from({ length: t }).map((_, i) => (
        <span
          key={i}
          className="w-1 rounded-sm"
          style={{
            height: `${8 + (i / t) * 12}px`,
            background: i < used ? "var(--accent-gold)" : "var(--border)",
            boxShadow: i < used ? "0 0 4px rgba(227,179,76,0.5)" : undefined,
          }}
        />
      ))}
    </div>
  );
}

export function RiskDots({ risk }: { risk: 1 | 2 | 3 | 4 }) {
  return (
    <div className="flex items-end gap-0.5" title={`Risco ${risk}/4`}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i}
          className="w-0.5 rounded-sm"
          style={{
            height: `${4 + i * 2}px`,
            background: i <= risk
              ? (risk >= 4 ? "var(--loss)" : risk >= 2 ? "var(--accent-gold)" : "var(--info)")
              : "var(--border)",
          }}
        />
      ))}
    </div>
  );
}

export function CountUpNumber({ value, format, className }:
  { value: number; format: (v: number) => string; className?: string }) {
  const [display, setDisplay] = useState(value);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const prev = useRef(value);

  useEffect(() => {
    const from = prev.current;
    const to = value;
    if (from === to) return;
    setFlash(to > from ? "up" : "down");
    const start = performance.now();
    const dur = 500;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(from + (to - from) * eased);
      if (p < 1) raf = requestAnimationFrame(step);
      else prev.current = to;
    };
    raf = requestAnimationFrame(step);
    const clr = setTimeout(() => setFlash(null), 320);
    return () => { cancelAnimationFrame(raf); clearTimeout(clr); };
  }, [value]);

  return (
    <span className={`${className ?? ""} ${flash === "up" ? "flash-up" : flash === "down" ? "flash-down" : ""}`}>
      {format(display)}
    </span>
  );
}

export function HoldToFire({ onFire, label = "Segurar para fechar tudo", holdMs = 1500 }:
  { onFire: () => void; label?: string; holdMs?: number }) {
  const [progress, setProgress] = useState(0);
  const raf = useRef(0);
  const start = useRef(0);
  const firing = useRef(false);

  function startHold() {
    if (firing.current) return;
    start.current = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - start.current) / holdMs);
      setProgress(p);
      if (p >= 1) {
        firing.current = true;
        setProgress(0);
        onFire();
        setTimeout(() => { firing.current = false; }, 400);
      } else {
        raf.current = requestAnimationFrame(step);
      }
    };
    raf.current = requestAnimationFrame(step);
  }
  function stopHold() {
    cancelAnimationFrame(raf.current);
    setProgress(0);
  }

  const R = 20;
  const C = 2 * Math.PI * R;

  return (
    <button
      onPointerDown={startHold}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      className="relative flex flex-1 items-center justify-center gap-2 rounded-[10px] border border-[color:var(--loss)]/70 px-4 py-3 text-xs font-medium text-[color:var(--loss)] transition select-none overflow-hidden"
      style={{ background: progress > 0 ? `rgba(229,72,77,${0.05 + progress * 0.12})` : "transparent" }}
    >
      <svg className="absolute inset-0 h-full w-full pointer-events-none" preserveAspectRatio="none" viewBox="0 0 100 40">
        <rect
          x="0.5" y="0.5" width="99" height="39" rx="9.5" fill="none"
          stroke="var(--loss)" strokeWidth="1.2"
          strokeDasharray={`${progress * 278} 278`}
          style={{ transition: progress === 0 ? "stroke-dasharray 200ms" : "none" }}
        />
      </svg>
      <ShieldIcon />
      <span className="caps text-[11px]">{label}</span>
    </button>
  );
}

function ShieldIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
    </svg>
  );
}

export function useCascade(index: number) {
  return { style: { animationDelay: `${index * 40}ms` }, className: "card-in" };
}
