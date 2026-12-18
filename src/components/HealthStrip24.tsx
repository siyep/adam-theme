import { memo, useMemo } from "react";

export type HealthSegmentLevel = "healthy" | "tan" | "amber" | "orange" | "red" | "nodata";

export type HealthSegmentInput =
  | string
  | {
      status?: string | null;
      latencyMs?: number | null;
      lossPct?: number | null;
      label?: string;
    };

export interface HealthStrip24Props {
  /** Up to 24 time-slice health readings; shorter arrays left-pad with dim gray no-data slots. */
  segments: ReadonlyArray<HealthSegmentInput>;
  /** Total displayed slots (default: 24). */
  count?: number;
  /** Optional inline compact legend below the strip. */
  showLegend?: boolean;
  ariaLabel?: string;
  className?: string;
}

const LEVEL_CLASS: Record<HealthSegmentLevel, string> = {
  healthy: "obs-health-seg--healthy",
  tan: "obs-health-seg--tan",
  amber: "obs-health-seg--amber",
  orange: "obs-health-seg--orange",
  red: "obs-health-seg--red",
  nodata: "obs-health-seg--nodata",
};

const LEVEL_LABEL: Record<HealthSegmentLevel, string> = {
  healthy: "正常",
  tan: "略高",
  amber: "波动",
  orange: "异常",
  red: "严重",
  nodata: "无数据",
};

function resolveLevel(item: HealthSegmentInput | undefined): {
  level: HealthSegmentLevel;
  title: string;
} {
  if (item === undefined || item === null) {
    return { level: "nodata", title: LEVEL_LABEL.nodata };
  }

  if (typeof item === "string") {
    const s = item.trim().toLowerCase();
    if (s === "healthy" || s === "ok" || s === "online" || s === "good") {
      return { level: "healthy", title: LEVEL_LABEL.healthy };
    }
    if (s === "tan" || s === "mild" || s === "elevated") {
      return { level: "tan", title: LEVEL_LABEL.tan };
    }
    if (s === "amber" || s === "degraded" || s === "warn" || s === "warning") {
      return { level: "amber", title: LEVEL_LABEL.amber };
    }
    if (s === "red" || s === "critical" || s === "outage" || s === "down") {
      return { level: "red", title: LEVEL_LABEL.red };
    }
    if (s === "orange" || s === "abnormal" || s === "high" || s === "bad") {
      return { level: "orange", title: LEVEL_LABEL.orange };
    }
    return { level: "nodata", title: LEVEL_LABEL.nodata };
  }

  let level: HealthSegmentLevel = "nodata";
  if (item.status) {
    level = resolveLevel(item.status).level;
  } else {
    const loss = typeof item.lossPct === "number" && Number.isFinite(item.lossPct) ? item.lossPct : null;
    const ms = typeof item.latencyMs === "number" && Number.isFinite(item.latencyMs) ? item.latencyMs : null;

    if (loss !== null && loss >= 10) level = "red";
    else if (loss !== null && loss >= 5) level = "orange";
    else if (loss !== null && loss > 0) level = "amber";
    else if (ms !== null && ms >= 200) level = "orange";
    else if (ms !== null && ms >= 130) level = "amber";
    else if (ms !== null && ms >= 80) level = "tan";
    else if (ms !== null) level = "healthy";
  }

  const parts: string[] = [item.label ? `${item.label}: ${LEVEL_LABEL[level]}` : LEVEL_LABEL[level]];
  if (typeof item.latencyMs === "number" && Number.isFinite(item.latencyMs)) {
    parts.push(`${Math.round(item.latencyMs)} ms`);
  }
  if (typeof item.lossPct === "number" && Number.isFinite(item.lossPct) && item.lossPct > 0) {
    parts.push(`${item.lossPct.toFixed(1)}% 丢包`);
  }

  return { level, title: parts.join(" · ") };
}

/**
 * Compact legend matching `.obs-health-seg--*` palette.
 */
export const HealthLegend = memo(function HealthLegend({
  className = "",
}: {
  className?: string;
}) {
  const items: Array<{ level: HealthSegmentLevel; text: string }> = [
    { level: "healthy", text: "正常" },
    { level: "tan", text: "略高" },
    { level: "amber", text: "波动" },
    { level: "orange", text: "异常" },
    { level: "red", text: "严重" },
    { level: "nodata", text: "无数据" },
  ];

  return (
    <div
      className={`obs-mono flex flex-wrap items-center gap-3 text-[10px] text-[var(--obs-text-secondary)] ${className}`}
    >
      {items.map((item) => (
        <span key={item.level} className="inline-flex items-center gap-1.5">
          <span
            className={`inline-block h-2.5 w-2.5 rounded-[2.5px] ${LEVEL_CLASS[item.level]}`}
            aria-hidden="true"
          />
          {item.text}
        </span>
      ))}
    </div>
  );
});

/**
 * Multi-Segment Health Strip
 */
export const HealthStrip24 = memo(function HealthStrip24({
  segments,
  count = 24,
  showLegend = false,
  ariaLabel = "24 段健康条",
  className = "",
}: HealthStrip24Props) {
  const normalized = useMemo(() => {
    const slotCount = Math.max(1, count);
    const tail = segments.slice(-slotCount).map(resolveLevel);
    if (tail.length >= slotCount) return tail;
    const pad = Array.from({ length: slotCount - tail.length }, () => ({
      level: "nodata" as HealthSegmentLevel,
      title: LEVEL_LABEL.nodata,
    }));
    return [...pad, ...tail];
  }, [segments, count]);

  const dense = normalized.length > 30;

  return (
    <div className={className}>
      <div
        className={`obs-health-strip ${dense ? "obs-health-strip--dense" : ""}`}
        role="img"
        aria-label={ariaLabel}
      >
        {normalized.map((seg, idx) => (
          <span
            key={idx}
            className={`obs-health-seg ${LEVEL_CLASS[seg.level]}`}
            title={seg.title}
          />
        ))}
      </div>
      {showLegend ? <HealthLegend className="mt-2.5" /> : null}
    </div>
  );
});

/* ---------- Vertical Mint Tick Bars (Network Quality Table Trend Column — B11) ---------- */

export interface QualityTickSample {
  ms: number | null;
  status?: string | null;
}

export interface QualityTickBarsProps {
  ticks: ReadonlyArray<QualityTickSample | number | null>;
  maxTicks?: number;
  className?: string;
}

export const QualityTickBars = memo(function QualityTickBars({
  ticks,
  maxTicks = 24,
  className = "",
}: QualityTickBarsProps) {
  const items = useMemo(() => {
    const slice = ticks.slice(-maxTicks).map((t) =>
      typeof t === "number" || t === null
        ? { ms: t, level: t === null ? ("nodata" as HealthSegmentLevel) : ("healthy" as HealthSegmentLevel) }
        : {
            ms: typeof t.ms === "number" && Number.isFinite(t.ms) ? t.ms : null,
            level: t.status ? resolveLevel(t.status).level : t.ms === null ? "nodata" : "healthy",
          },
    );
    const maxMs = Math.max(...slice.map((s) => s.ms ?? 0), 1);
    return slice.map((s) => ({
      pct: s.ms === null ? 18 : Math.max(22, Math.min(100, Math.round((s.ms / maxMs) * 100))),
      level: s.level,
      ms: s.ms,
    }));
  }, [ticks, maxTicks]);

  if (items.length === 0) {
    return <span className="obs-mono text-[10px] text-[var(--obs-text-muted)]">--</span>;
  }

  return (
    <div className={`obs-tick-row ${className}`} aria-hidden="true">
      {items.map((item, idx) => (
        <span
          key={idx}
          className="obs-tick-bar"
          style={{
            height: `${item.pct}%`,
            backgroundColor:
              item.level === "nodata"
                ? "var(--obs-nodata)"
                : item.level === "orange"
                  ? "var(--obs-orange)"
                  : item.level === "amber"
                    ? "var(--obs-amber)"
                    : item.level === "tan"
                      ? "var(--obs-tan)"
                      : "var(--obs-mint)",
          }}
          title={item.ms === null ? "No data" : `${Math.round(item.ms)} ms`}
        />
      ))}
    </div>
  );
});