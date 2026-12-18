import { memo, useId, useMemo } from "react";

export interface LatencySparkPoint {
  ts?: number;
  ms: number | null;
  loss?: number | null;
}

export interface LatencySparklineProps {
  points: LatencySparkPoint[];
  width?: number;
  height?: number;
  /** Minimum vertical span (ms) so calm/flat periods render as a steady straight line. */
  minSpanMs?: number;
  /** Show bottom-right monospace PEAK readout. */
  showPeak?: boolean;
  className?: string;
}

interface Coord {
  x: number;
  y: number;
  loss: number;
}

/**
 * Fritsch-Carlson monotone cubic spline to SVG path.
 * Produces smooth curves while keeping flat segments strictly horizontal (zero overshoot).
 */
function buildMonotonePath(coords: Coord[]): string {
  const n = coords.length;
  if (n === 0) return "";
  if (n === 1) return `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)} L${coords[1].x.toFixed(1)},${coords[1].y.toFixed(1)}`;
  }

  const dx = new Array<number>(n - 1);
  const slopes = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(0.001, coords[i + 1].x - coords[i].x);
    slopes[i] = (coords[i + 1].y - coords[i].y) / dx[i];
  }

  const tangents = new Array<number>(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    const s0 = slopes[i - 1];
    const s1 = slopes[i];
    if (s0 * s1 <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = dx[i - 1] + 2 * dx[i];
      const w2 = 2 * dx[i - 1] + dx[i];
      tangents[i] = (w1 + w2) / (w1 / s0 + w2 / s1);
    }
  }

  const parts: string[] = [`M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`];
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const cp1x = coords[i].x + h;
    const cp1y = coords[i].y + tangents[i] * h;
    const cp2x = coords[i + 1].x - h;
    const cp2y = coords[i + 1].y - tangents[i + 1] * h;
    parts.push(
      `C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${coords[i + 1].x.toFixed(1)},${coords[i + 1].y.toFixed(1)}`,
    );
  }
  return parts.join(" ");
}

/**
 * Card 24h Latency Sparkline (A3, B10)
 * - 1.5px mint curve with faint mint vertical area gradient & soft outer glow
 * - Minimum Y-span floor keeps flat periods calm and straight without exaggerating noise
 * - Bright end dot with soft halo; small orange markers on packet-loss spikes
 * - In-place SVG coordinate updates with stable gradient ID (zero flicker)
 */
export const LatencySparkline = memo(function LatencySparkline({
  points,
  width = 160,
  height = 38,
  minSpanMs = 12,
  showPeak = true,
  className = "",
}: LatencySparklineProps) {
  const rawId = useId();
  const gradId = `obs-spark-mint-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const computed = useMemo(() => {
    const valid: Array<{ ms: number; loss: number }> = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p && p.ms !== null && Number.isFinite(p.ms) && p.ms >= 0) {
        const loss =
          p.loss !== null && p.loss !== undefined && Number.isFinite(p.loss) && p.loss > 0
            ? p.loss
            : 0;
        valid.push({ ms: p.ms, loss });
      }
    }

    if (valid.length < 2) {
      return null;
    }

    let rawMin = valid[0].ms;
    let rawMax = valid[0].ms;
    for (let i = 1; i < valid.length; i++) {
      if (valid[i].ms < rawMin) rawMin = valid[i].ms;
      if (valid[i].ms > rawMax) rawMax = valid[i].ms;
    }

    const rawSpan = rawMax - rawMin;
    const floorSpan = Math.max(4, minSpanMs);
    let yLo: number;
    let yHi: number;

    if (rawSpan < floorSpan) {
      const mid = (rawMin + rawMax) * 0.5;
      yLo = Math.max(0, mid - floorSpan * 0.5);
      yHi = yLo + floorSpan;
    } else {
      yLo = Math.max(0, rawMin - rawSpan * 0.12);
      yHi = rawMax + rawSpan * 0.12;
    }

    const span = Math.max(yHi - yLo, 1);
    const padLeft = 3;
    const padRight = 7; // Leave room for terminal dot halo
    const padTop = 5;
    const padBottom = 4;
    const drawW = Math.max(10, width - padLeft - padRight);
    const drawH = Math.max(8, height - padTop - padBottom);
    const xStep = drawW / (valid.length - 1);

    const coords: Coord[] = valid.map((pt, i) => ({
      x: padLeft + i * xStep,
      y: height - padBottom - ((pt.ms - yLo) / span) * drawH,
      loss: pt.loss,
    }));

    const linePath = buildMonotonePath(coords);
    const first = coords[0];
    const last = coords[coords.length - 1];
    const areaPath = `${linePath} L${last.x.toFixed(1)},${height} L${first.x.toFixed(1)},${height} Z`;
    const lossCoords = coords.filter((c) => c.loss > 0);

    return {
      linePath,
      areaPath,
      last,
      lossCoords,
      peakMs: rawMax,
    };
  }, [points, width, height, minSpanMs]);

  if (!computed) {
    return (
      <div className={`flex flex-col items-end justify-end ${className}`}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-9 w-full max-w-[172px]"
          aria-hidden="true"
        >
          <line
            x1="4"
            y1={height * 0.65}
            x2={width - 8}
            y2={height * 0.65}
            stroke="var(--obs-border-subtle)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
        </svg>
        {showPeak ? (
          <span className="obs-mono mt-0.5 text-[9px] tracking-[0.14em] text-[var(--obs-text-muted)]">
            PEAK --
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-end ${className}`}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-9 w-full max-w-[172px] overflow-visible"
        role="img"
        aria-label={`Latency sparkline, peak ${Math.round(computed.peakMs)} ms`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--obs-mint)" stopOpacity="0.30" />
            <stop offset="68%" stopColor="var(--obs-mint)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--obs-mint)" stopOpacity="0" />
          </linearGradient>
        </defs>

        <path d={computed.areaPath} fill={`url(#${gradId})`} />

        <path
          d={computed.linePath}
          fill="none"
          stroke="var(--obs-mint)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="obs-svg-glow--mint"
        />

        {computed.lossCoords.map((c, idx) => (
          <circle
            key={idx}
            cx={c.x}
            cy={c.y}
            r="2.3"
            fill="var(--obs-orange)"
            stroke="var(--obs-bg-canvas)"
            strokeWidth="0.9"
          />
        ))}

        {/* Haloed bright terminal dot */}
        <circle
          cx={computed.last.x}
          cy={computed.last.y}
          r="5.5"
          fill="var(--obs-mint)"
          opacity="0.22"
        />
        <circle
          cx={computed.last.x}
          cy={computed.last.y}
          r="2.3"
          fill="var(--obs-mint)"
          stroke="var(--obs-surface-card-solid)"
          strokeWidth="1.15"
        />
      </svg>

      {showPeak ? (
        <span className="obs-mono mt-0.5 text-[9px] tracking-[0.14em] text-[var(--obs-text-muted)]">
          PEAK {Math.round(computed.peakMs)}ms
        </span>
      ) : null}
    </div>
  );
});