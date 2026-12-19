import { memo, useEffect, useRef } from "react";

export interface ThroughputSample {
  ts?: number;
  downBps: number;
  upBps: number;
}

export interface ThroughputRibbonProps {
  /** Ordered oldest -> newest throughput samples (bytes/sec per direction). */
  series: ThroughputSample[];
  /** Fallback width when not stretched by parent container (px). */
  width?: number;
  /** Canvas display height (px). */
  height?: number;
  /** Expected interval between live ticks for smooth leftward scroll (ms). */
  tickIntervalMs?: number;
  /** Minimum scale floor (bytes/sec) so idle traffic stays calm near baseline. */
  minScaleBps?: number;
  className?: string;
}

const VISIBLE_SLOTS = 20;
const BUFFER_LEN = VISIBLE_SLOTS + 2;
const RIGHT_HALO_PAD = 10;

interface PaletteCache {
  gold: string;
  goldBright: string;
  goldRgb: string;
}

function readPalette(): PaletteCache {
  if (typeof window === "undefined") {
    return { gold: "#f0b35a", goldBright: "#ffe4b5", goldRgb: "240, 179, 90" };
  }
  const s = getComputedStyle(document.documentElement);
  return {
    gold: s.getPropertyValue("--obs-gold").trim() || "#f0b35a",
    goldBright: s.getPropertyValue("--obs-gold-bright").trim() || "#ffe4b5",
    goldRgb: s.getPropertyValue("--obs-gold-rgb").trim() || "240, 179, 90",
  };
}

function sampleTotalBps(sample: ThroughputSample | undefined): number {
  if (!sample) return 0;
  const d = Number.isFinite(sample.downBps) && sample.downBps > 0 ? sample.downBps : 0;
  const u = Number.isFinite(sample.upBps) && sample.upBps > 0 ? sample.upBps : 0;
  return d + u;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function evalCubicBezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return (
    mt * mt * mt * p0 +
    3 * mt * mt * t * p1 +
    3 * mt * t * t * p2 +
    t * t * t * p3
  );
}

/**
 * KPI Throughput Gold Gradient Ribbon (A2, B10)
 * - Wide gold vertical gradient area (35% top -> 0% baseline) with 1.5px bright top spline
 * - Continuous sub-pixel leftward scroll between 1s ticks via uniform Catmull-Rom
 * - Bright white-gold leading dot with soft radial halo pinned to newest right edge
 * - Pauses automatically when tab is hidden or scrolled out of view
 * - Under prefers-reduced-motion: snaps discretely on new ticks with zero continuous scroll
 */
export const ThroughputRibbon = memo(function ThroughputRibbon({
  series,
  width = 220,
  height = 44,
  tickIntervalMs = 1000,
  minScaleBps = 64 * 1024,
  className = "",
}: ThroughputRibbonProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufRef = useRef<number[]>([]);
  const seededRef = useRef(false);
  const prevSeriesRef = useRef<ThroughputSample[] | null>(null);
  const prevTsRef = useRef<number | undefined>(undefined);
  const tickStartRef = useRef<number>(0);
  const displayMaxRef = useRef<number>(minScaleBps);
  const paletteRef = useRef<PaletteCache>(readPalette());
  const drawOnceRef = useRef<(() => void) | null>(null);

  // Ingest incoming series updates without resetting active animation loop
  useEffect(() => {
    const totals = series.map(sampleTotalBps);

    if (!seededRef.current) {
      if (totals.length === 0) {
        bufRef.current = new Array<number>(BUFFER_LEN).fill(0);
      } else {
        const tail = totals.slice(-BUFFER_LEN);
        const padVal = tail[0] ?? 0;
        bufRef.current =
          tail.length >= BUFFER_LEN
            ? tail
            : [...new Array<number>(BUFFER_LEN - tail.length).fill(padVal), ...tail];
        displayMaxRef.current = Math.max(minScaleBps, ...bufRef.current);
        seededRef.current = true;
      }
      prevSeriesRef.current = series;
      prevTsRef.current = series[series.length - 1]?.ts;
      tickStartRef.current = performance.now() - tickIntervalMs;
      drawOnceRef.current?.();
      return;
    }

    const latest = series[series.length - 1];
    const hasNewTs = latest?.ts !== undefined && latest.ts !== prevTsRef.current;
    const hasNewRef = latest?.ts === undefined && series !== prevSeriesRef.current;

    if (totals.length > 0 && (hasNewTs || hasNewRef)) {
      const nextVal = totals[totals.length - 1];
      const nextBuf = bufRef.current.slice(1);
      nextBuf.push(nextVal);
      bufRef.current = nextBuf;
      tickStartRef.current = performance.now();
    }

    prevSeriesRef.current = series;
    prevTsRef.current = latest?.ts;
    drawOnceRef.current?.();
  }, [series, tickIntervalMs, minScaleBps]);

  // Main canvas lifecycle, ResizeObserver, visibility & IntersectionObserver gating
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let prefersReduced = motionQuery.matches;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let cssW = width;
    let cssH = height;
    let isVisible = true;
    let disposed = false;
    let rafId = 0;

    const pts = Array.from({ length: BUFFER_LEN }, () => ({ x: 0, y: 0 }));
    paletteRef.current = readPalette();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      cssW = Math.max(80, Math.round(rect.width || width));
      cssH = Math.max(28, Math.round(rect.height || height));
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.floor(cssW * dpr);
      const h = Math.floor(cssH * dpr);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const renderFrame = (now: number) => {
      if (disposed) return;

      const buf = bufRef.current;
      if (buf.length < BUFFER_LEN) return;

      const { gold, goldBright, goldRgb } = paletteRef.current;
      const drawW = Math.max(40, cssW - RIGHT_HALO_PAD);
      const topPad = 6;
      const baseY = cssH - 2;
      const usableH = Math.max(10, baseY - topPad);
      const minRibbonH = 3.5;

      // Smoothly breathe vertical scale toward active window peak
      let windowPeak = minScaleBps;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] > windowPeak) windowPeak = buf[i];
      }
      const targetMax = windowPeak * 1.14;
      if (prefersReduced) {
        displayMaxRef.current = targetMax;
      } else {
        displayMaxRef.current += (targetMax - displayMaxRef.current) * 0.08;
      }
      const scaleMax = Math.max(minScaleBps, displayMaxRef.current);

      const safeInterval = Math.max(200, tickIntervalMs);
      const progress = prefersReduced
        ? 1
        : clamp((now - tickStartRef.current) / safeInterval, 0, 1);

      const stepX = drawW / (VISIBLE_SLOTS - 1);

      for (let i = 0; i < BUFFER_LEN; i++) {
        const norm = clamp(buf[i] / scaleMax, 0, 1);
        const hPx = minRibbonH + norm * (usableH - minRibbonH);
        pts[i].x = (i - 1 - progress) * stepX;
        pts[i].y = baseY - hPx;
      }

      ctx.clearRect(0, 0, cssW, cssH);

      // Compute leading right-edge Y from exact clamped cubic segment crossing x = drawW
      const leadIdx = VISIBLE_SLOTS;
      const lp0 = pts[leadIdx - 1];
      const lp1 = pts[leadIdx];
      const lp2 = pts[leadIdx + 1];
      const lcy1 = clamp(lp1.y + (lp2.y - lp0.y) / 6, topPad, baseY - minRibbonH);
      const lcy2 = clamp(lp2.y - (lp2.y - lp1.y) / 6, topPad, baseY - minRibbonH);
      const leadY = clamp(
        evalCubicBezier(lp1.y, lcy1, lcy2, lp2.y, progress),
        topPad,
        baseY - minRibbonH,
      );

      // Clip ribbon + stroke cleanly at drawW so leading halo blooms freely into RIGHT_HALO_PAD
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, drawW, cssH);
      ctx.clip();

      const buildSpline = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 0; i < BUFFER_LEN - 1; i++) {
          const p0 = pts[Math.max(0, i - 1)];
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const p3 = pts[Math.min(BUFFER_LEN - 1, i + 2)];
          const cp1x = p1.x + (p2.x - p0.x) / 6;
          const cp1y = clamp(p1.y + (p2.y - p0.y) / 6, topPad, baseY - minRibbonH);
          const cp2x = p2.x - (p3.x - p1.x) / 6;
          const cp2y = clamp(p2.y - (p3.y - p1.y) / 6, topPad, baseY - minRibbonH);
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
        }
      };

      // Silky Adam-grade warm golden aurora fill divided into crisp rectangular micro-bricks (10x4px rhythm)
      buildSpline();
      ctx.lineTo(pts[BUFFER_LEN - 1].x, baseY);
      ctx.lineTo(pts[0].x, baseY);
      ctx.closePath();

      const areaGrad = ctx.createLinearGradient(0, topPad, 0, baseY);
      areaGrad.addColorStop(0, `rgba(${goldRgb}, 0.36)`);
      areaGrad.addColorStop(0.45, `rgba(${goldRgb}, 0.16)`);
      areaGrad.addColorStop(0.84, `rgba(${goldRgb}, 0.04)`);
      areaGrad.addColorStop(1, `rgba(${goldRgb}, 0)`);
      ctx.fillStyle = areaGrad;
      ctx.fill();

      // Carve hairline gaps matching the 10px+2px rectangular bar cadence (destination-out adapts to dark & light modes)
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
      for (let gx = 10; gx < drawW; gx += 12) {
        ctx.fillRect(gx, topPad, 2, baseY - topPad + 1);
      }
      ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
      for (let gy = baseY - 4; gy > topPad; gy -= 5.5) {
        ctx.fillRect(0, gy - 1.5, drawW, 1.5);
      }
      ctx.restore();

      // Whisper-soft ambient bloom under top spline
      buildSpline();
      const glowGrad = ctx.createLinearGradient(0, 0, drawW, 0);
      glowGrad.addColorStop(0, `rgba(${goldRgb}, 0.06)`);
      glowGrad.addColorStop(0.65, `rgba(${goldRgb}, 0.24)`);
      glowGrad.addColorStop(1, `rgba(${goldRgb}, 0.42)`);
      ctx.strokeStyle = glowGrad;
      ctx.lineWidth = 4.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();

      // Razor-fine luminous champagne-gold crest line (1.5px)
      const strokeGrad = ctx.createLinearGradient(0, 0, drawW, 0);
      strokeGrad.addColorStop(0, `rgba(${goldRgb}, 0.34)`);
      strokeGrad.addColorStop(0.62, gold);
      strokeGrad.addColorStop(1, goldBright);
      ctx.strokeStyle = strokeGrad;
      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();

      ctx.restore();

      // Luminous leading star-dot + warm radial halo at right edge
      const halo = ctx.createRadialGradient(drawW, leadY, 0.5, drawW, leadY, 9);
      halo.addColorStop(0, `rgba(${goldRgb}, 0.68)`);
      halo.addColorStop(0.45, `rgba(${goldRgb}, 0.22)`);
      halo.addColorStop(1, `rgba(${goldRgb}, 0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(drawW, leadY, 9, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = goldBright;
      ctx.beginPath();
      ctx.arc(drawW, leadY, 2.2, 0, Math.PI * 2);
      ctx.fill();

      const scaleSettled = Math.abs(targetMax - displayMaxRef.current) <= targetMax * 0.005;
      return progress < 1 || !scaleSettled;
    };

    let lastDraw=-Infinity;
    const loop = (now: number) => {
      rafId = 0;
      if (disposed || prefersReduced || !isVisible || document.hidden) return;
      if(now-lastDraw < 1000/30){rafId=requestAnimationFrame(loop);return;}
      lastDraw=now;
      const needsMore = renderFrame(now);
      if (needsMore) {
        rafId = requestAnimationFrame(loop);
      }
    };

    const startIfAllowed = () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      if (disposed) return;
      if (prefersReduced) {
        renderFrame(performance.now());
      } else if (isVisible && !document.hidden) {
        rafId = requestAnimationFrame(loop);
      }
    };

    drawOnceRef.current = () => {
      startIfAllowed();
    };

    resize();
    startIfAllowed();

    const ro = new ResizeObserver(() => {
      resize();
      renderFrame(performance.now());
    });
    ro.observe(canvas);

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible) startIfAllowed();
        else {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0.05 },
    );
    io.observe(canvas);

    const onVisibility = () => {
      if (!document.hidden) startIfAllowed();
      else {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onMotionChange = (e: MediaQueryListEvent) => {
      prefersReduced = e.matches;
      startIfAllowed();
    };
    motionQuery.addEventListener("change", onMotionChange);

    // Refresh cached CSS color tokens when DStatus switches data-atlas on <html>
    const mo = new MutationObserver(() => {
      paletteRef.current = readPalette();
      renderFrame(performance.now());
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-atlas", "style"],
    });

    return () => {
      disposed = true;
      drawOnceRef.current = null;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery.removeEventListener("change", onMotionChange);
    };
  }, [width, height, tickIntervalMs, minScaleBps]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className={`block w-full ${className}`}
      aria-hidden="true"
    />
  );
});