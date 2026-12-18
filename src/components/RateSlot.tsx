import { memo } from "react";

export type RateUnitMode = "bytes" | "bits";

export interface SplitRate {
  value: string;
  unit: string;
}

const BYTE_UNITS = ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"] as const;
const BIT_UNITS = ["bps", "Kbps", "Mbps", "Gbps", "Tbps"] as const;

/**
 * Splits a raw bytes/sec figure into a fixed-budget numeric string + unit
 * so discrete 1s ticks never cause horizontal reflow jitter.
 */
export function splitRate(
  bytesPerSec: number | null | undefined,
  unitMode: RateUnitMode = "bytes",
): SplitRate {
  if (
    bytesPerSec === null ||
    bytesPerSec === undefined ||
    !Number.isFinite(bytesPerSec) ||
    bytesPerSec < 0
  ) {
    return { value: "--", unit: "" };
  }

  const isBits = unitMode === "bits";
  const scaled = isBits ? bytesPerSec * 8 : bytesPerSec;
  const base = isBits ? 1000 : 1024;
  const units = isBits ? BIT_UNITS : BYTE_UNITS;

  if (scaled < 1) {
    return { value: "0", unit: units[0] };
  }

  const idx = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(scaled) / Math.log(base))));
  const val = scaled / base ** idx;

  // 对齐 DStatus / mjj.co.fo 读数精度：个位数保留两位小数（如 5.85Mbps），十位数保留一位，百位以上取整
  const formatted =
    idx === 0 || val >= 100 ? String(Math.round(val)) : val < 10 ? val.toFixed(2) : val.toFixed(1);

  return { value: formatted, unit: units[idx] };
}

export interface RateSlotProps {
  direction: "down" | "up";
  /** Raw rate in bytes/sec (standard DStatus telemetry unit). */
  bytesPerSec: number | null | undefined;
  /** Display as B/s..GB/s ("bytes") or bps..Gbps ("bits"). */
  unitMode?: RateUnitMode;
  className?: string;
}

/**
 * Single directional rate slot (A1, C15)
 * Uses Part 1 `.obs-rate-slot` grid columns (`1ch minmax(4.4ch, auto) 4.2ch`)
 * so discrete 1s jumps never shift the arrow, number, or unit.
 */
export const RateSlot = memo(function RateSlot({
  direction,
  bytesPerSec,
  unitMode = "bytes",
  className = "",
}: RateSlotProps) {
  const { value, unit } = splitRate(bytesPerSec, unitMode);
  const arrow = direction === "down" ? "↓" : "↑";
  const dirClass = direction === "down" ? "obs-rate-slot--down" : "obs-rate-slot--up";
  const ariaDir = direction === "down" ? "下行" : "上行";

  return (
    <span
      className={`obs-rate-slot ${dirClass} ${className}`}
      aria-label={`${ariaDir} ${value}${unit ? ` ${unit}` : ""}`}
    >
      <span className="obs-rate-arrow" aria-hidden="true">
        {arrow}
      </span>
      <span className="obs-rate-val">{value}</span>
      <span className="obs-rate-unit">{unit}</span>
    </span>
  );
});

export interface RatePairProps {
  downBps: number | null | undefined;
  upBps: number | null | undefined;
  unitMode?: RateUnitMode;
  className?: string;
}

/**
 * Paired gold-down / blue-up rate readout using Part 1 `.obs-rate-pair`.
 */
export const RatePair = memo(function RatePair({
  downBps,
  upBps,
  unitMode = "bytes",
  className = "",
}: RatePairProps) {
  return (
    <span className={`obs-rate-pair ${className}`}>
      <RateSlot direction="down" bytesPerSec={downBps} unitMode={unitMode} />
      <RateSlot direction="up" bytesPerSec={upBps} unitMode={unitMode} />
    </span>
  );
});