import { memo, useEffect, useMemo, useRef } from "react";

export interface GlobeRegion {
  code: string;
  lat: number;
  lon: number;
}

export interface GlobeArc {
  from: string;
  to: string;
}

export interface ObservatoryGlobeProps {
  /** Active regions rendered as pulsing endpoints + mono labels. */
  regions?: GlobeRegion[];
  /** Optional explicit region code pairs for animated arcs; defaults to sequential hops. */
  arcs?: GlobeArc[];
  /** Starting Z-DEPTH readout value in Mly (drifts live unless reduced-motion is active). */
  baseZDepthMly?: number;
  className?: string;
}

const DEFAULT_REGIONS: GlobeRegion[] = [
  { code: "CN", lat: 31.2, lon: 121.5 },
  { code: "HK", lat: 22.3, lon: 114.2 },
  { code: "JP", lat: 35.7, lon: 139.7 },
  { code: "SG", lat: 1.35, lon: 103.8 },
  { code: "DE", lat: 50.1, lon: 8.68 },
  { code: "US", lat: 37.4, lon: -122.1 },
];

/**
 * Compact 32x16 equirectangular continent bitmask (zero external assets).
 * Rows: +90deg -> -90deg latitude; Cols: -180deg -> +180deg longitude.
 */
const LAND_MASK: readonly string[] = [
  "..........####..................",
  ".#############...###############",
  ".#########....#.###############.",
  "....#######....##############...",
  "....######.....##############...",
  ".....####......#############....",
  "......###.....#######.#####.....",
  "........####...######...###.....",
  "........#####....###.....#####..",
  ".........####....####.....####..",
  ".........###.....##.......####..",
  ".........##.................####",
  ".........#....................#.",
  "................................",
  "................................",
  "................................",
];

function isLand(latDeg: number, lonDeg: number): boolean {
  const row = Math.min(15, Math.max(0, Math.floor(((90 - latDeg) / 180) * 16)));
  const normLon = ((((lonDeg + 180) % 360) + 360) % 360);
  const col = Math.min(31, Math.max(0, Math.floor((normLon / 360) * 32)));
  return LAND_MASK[row]?.[col] === "#";
}

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  land: boolean;
}

interface DustParticle {
  angle: number;
  radiusMul: number;
  yJitter: number;
  size: number;
  alpha: number;
}

interface GlobePalette {
  gold: string;
  goldBright: string;
  goldRgb: string;
  mint: string;
  mintRgb: string;
  primary: string;
  muted: string;
}

function readGlobePalette(): GlobePalette {
  if (typeof window === "undefined") {
    return {
      gold: "#d4af63",
      goldBright: "#f4dfaa",
      goldRgb: "212, 175, 99",
      mint: "#4ade9e",
      mintRgb: "74, 222, 158",
      primary: "#ece7df",
      muted: "#78736a",
    };
  }
  const s = getComputedStyle(document.documentElement);
  return {
    gold: s.getPropertyValue("--obs-gold").trim() || "#d4af63",
    goldBright: s.getPropertyValue("--obs-gold-bright").trim() || "#f4dfaa",
    goldRgb: s.getPropertyValue("--obs-gold-rgb").trim() || "212, 175, 99",
    mint: s.getPropertyValue("--obs-mint").trim() || "#4ade9e",
    mintRgb: s.getPropertyValue("--obs-mint-rgb").trim() || "74, 222, 158",
    primary: s.getPropertyValue("--obs-text-primary").trim() || "#ece7df",
    muted: s.getPropertyValue("--obs-text-muted").trim() || "#78736a",
  };
}

function buildSphereLattice(count: number): SpherePoint[] {
  const pts: SpherePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;
    const latDeg = Math.asin(Math.max(-1, Math.min(1, y))) * (180 / Math.PI);
    const lonDeg = Math.atan2(z, x) * (180 / Math.PI);
    const land = isLand(latDeg, lonDeg);
    // Keep all land dots and ~22% ocean grid dots for clean sphere volume
    if (land || i % 5 === 0) {
      pts.push({ x, y, z, land });
    }
  }
  return pts;
}

function buildDustRing(count: number): DustParticle[] {
  return Array.from({ length: count }, (_, i) => ({
    angle: (i / count) * Math.PI * 2,
    radiusMul: 1.12 + ((i * 37) % 100) / 380,
    yJitter: (((i * 53) % 100) / 100 - 0.5) * 0.14,
    size: 0.7 + ((i * 19) % 10) / 11,
    alpha: 0.16 + ((i * 29) % 10) / 22,
  }));
}

function latLonToUnit(latDeg: number, lonDeg: number): { x: number; y: number; z: number } {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cosLat = Math.cos(lat);
  return {
    x: cosLat * Math.cos(lon),
    y: Math.sin(lat),
    z: cosLat * Math.sin(lon),
  };
}

function rotateY(p: { x: number; y: number; z: number }, rotY: number) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return {
    x: p.x * c - p.z * s,
    y: p.y,
    z: p.x * s + p.z * c,
  };
}

/**
 * Observatory Dotted Continent Globe (A4, C17)
 * - Dotted gold continents from compact embedded land-mask + sparse ocean volume
 * - Warm gold limb/rim glow, denser tilted dust ring, thin orbit ellipse
 * - Region arcs with traveling white-gold light point + pulsing endpoint nodes
 * - Drifting corner monospace "Z-DEPTH XX.X Mly" telemetry readout
 * - DPR capped at 2; pauses on document.hidden & off-screen IntersectionObserver
 * - Mobile (<= 540px) cuts point & dust density ~50%; reduced-motion renders static frame
 */
export const ObservatoryGlobe = memo(function ObservatoryGlobe({
  regions,
  arcs,
  className = "",
}: ObservatoryGlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeRegions = useMemo(
    () => (regions && regions.length > 0 ? regions : DEFAULT_REGIONS),
    [regions],
  );

  const arcPairs = useMemo(() => {
    const byCode = new Map<string, GlobeRegion>();
    for (const r of activeRegions) byCode.set(r.code.toUpperCase(), r);

    if (arcs && arcs.length > 0) {
      return arcs
        .map((a) => {
          const from = byCode.get(a.from.toUpperCase());
          const to = byCode.get(a.to.toUpperCase());
          return from && to ? { from, to } : null;
        })
        .filter((pair): pair is { from: GlobeRegion; to: GlobeRegion } => pair !== null);
    }

    const pairs: Array<{ from: GlobeRegion; to: GlobeRegion }> = [];
    const limit = Math.min(activeRegions.length - 1, 5);
    for (let i = 0; i < limit; i++) {
      pairs.push({ from: activeRegions[i], to: activeRegions[i + 1] });
    }
    if (activeRegions.length >= 3) {
      pairs.push({ from: activeRegions[0], to: activeRegions[2] });
    }
    return pairs;
  }, [activeRegions, arcs]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mobileQuery = window.matchMedia("(max-width: 540px)");

    let prefersReduced = motionQuery.matches;
    let isMobile = mobileQuery.matches;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let cssW = 360;
    let cssH = isMobile ? 210 : 320;
    let isVisible = true;
    let disposed = false;
    let rafId = 0;

    let spherePts = buildSphereLattice(isMobile ? 420 : 860);
    let dustPts = buildDustRing(isMobile ? 54 : 112);
    let palette = readGlobePalette();

    const bgStars = Array.from({ length: isMobile ? 16 : 30 }, (_, i) => ({
      rx: ((i * 71 + 13) % 100) / 100,
      ry: ((i * 43 + 7) % 100) / 100,
      phase: i * 0.9,
      gold: i % 3 !== 1,
    }));

    const regionUnits = activeRegions.map((r) => ({
      code: r.code.toUpperCase(),
      unit: latLonToUnit(r.lat, r.lon),
    }));

    const arcUnits = arcPairs.map((pair, i) => ({
      from: latLonToUnit(pair.from.lat, pair.from.lon),
      to: latLonToUnit(pair.to.lat, pair.to.lon),
      phaseOffset: i * 0.27,
      speed: 0.0042 + (i % 3) * 0.0007,
    }));

    // Initial rotation centers East Asia / Pacific slightly forward on load
    let rotY = -2.15;
    let frame = 0;

    const rebuildGeometry = () => {
      spherePts = buildSphereLattice(isMobile ? 420 : 860);
      dustPts = buildDustRing(isMobile ? 54 : 112);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      cssW = Math.max(140, Math.round(rect.width || 320));
      cssH = Math.max(140, Math.round(rect.height || (isMobile ? 210 : 320)));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const renderFrame = () => {
      if (disposed) return;

      const w = cssW;
      const h = cssH;
      const cx = w * 0.51;
      const cy = h * 0.5;
      const radius = Math.min(w, h) * 0.36;
      const { goldRgb, goldBright, mint, mintRgb, primary } = palette;

      ctx.clearRect(0, 0, w, h);

      // 1. Subtle ambient dust stars around globe
      for (const s of bgStars) {
        const twinkle = prefersReduced ? 0.55 : 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(frame * 0.025 + s.phase));
        ctx.fillStyle = s.gold
          ? `rgba(${goldRgb}, ${(0.28 * twinkle).toFixed(2)})`
          : `rgba(${goldRgb}, ${(0.14 * twinkle).toFixed(2)})`;
        ctx.fillRect(s.rx * w, s.ry * h, 1.3, 1.3);
      }

      // 2. Soft gold limb/rim glow around sphere perimeter
      const rimGrad = ctx.createRadialGradient(cx, cy, radius * 0.62, cx, cy, radius * 1.12);
      rimGrad.addColorStop(0, `rgba(${goldRgb}, 0)`);
      rimGrad.addColorStop(0.68, `rgba(${goldRgb}, 0.07)`);
      rimGrad.addColorStop(0.86, `rgba(${goldRgb}, 0.24)`);
      rimGrad.addColorStop(0.95, `rgba(${goldRgb}, 0.08)`);
      rimGrad.addColorStop(1, `rgba(${goldRgb}, 0)`);
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.12, 0, Math.PI * 2);
      ctx.fill();

      // Subtle crisp rim stroke
      ctx.strokeStyle = `rgba(${goldRgb}, 0.22)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();

      // 3. Thin tilted orbit ellipse
      const ringTilt = -0.29;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ringTilt);
      ctx.strokeStyle = `rgba(${goldRgb}, 0.22)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.32, radius * 0.37, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 4. Denser tilted dust ring (back half behind sphere)
      const cosT = Math.cos(ringTilt);
      const sinT = Math.sin(ringTilt);
      const drawDustHalf = (front: boolean) => {
        for (const d of dustPts) {
          const a = d.angle + rotY * 0.55;
          const sinA = Math.sin(a);
          if (front ? sinA < 0 : sinA >= 0) continue;
          const ex = Math.cos(a) * radius * 1.24 * d.radiusMul;
          const ey = (sinA * 0.36 + d.yJitter) * radius * d.radiusMul;
          const rx = ex * cosT - ey * sinT;
          const ry = ex * sinT + ey * cosT;
          ctx.fillStyle = `rgba(${goldRgb}, ${(d.alpha * (front ? 1 : 0.45)).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(cx + rx, cy + ry, d.size, 0, Math.PI * 2);
          ctx.fill();
        }
      };
      drawDustHalf(false);

      // 5. Dotted gold continent sphere + sparse ocean volume
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      for (let i = 0; i < spherePts.length; i++) {
        const p = spherePts[i];
        const rx = p.x * cosR - p.z * sinR;
        const rz = p.x * sinR + p.z * cosR;
        if (rz < -0.35 && !p.land) continue;
        const depth = (rz + 1) * 0.5;
        const limbBoost = Math.pow(Math.max(0, 1 - Math.abs(rz)), 2) * 0.22;
        const sx = cx + rx * radius;
        const sy = cy - p.y * radius;

        if (p.land) {
          const alpha = Math.min(0.95, 0.14 + depth * 0.68 + (rz > 0 ? limbBoost : 0));
          const dotR = 0.95 + depth * 0.95;
          ctx.fillStyle = rz > 0.55 ? goldBright : `rgba(${goldRgb}, ${alpha.toFixed(2)})`;
          if (rz > 0.55) {
            ctx.globalAlpha = alpha;
          }
          ctx.beginPath();
          ctx.arc(sx, sy, dotR, 0, Math.PI * 2);
          ctx.fill();
          if (rz > 0.55) {
            ctx.globalAlpha = 1;
          }
        } else {
          ctx.fillStyle = `rgba(${goldRgb}, ${(0.05 + depth * 0.14).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, 0.65, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Front half of dust ring over sphere
      drawDustHalf(true);

      // 6. Faint gold region arcs + bright traveling photon light point
      for (const arc of arcUnits) {
        const a = rotateY(arc.from, rotY);
        const b = rotateY(arc.to, rotY);
        if (a.z < -0.15 && b.z < -0.15) continue;

        const ax = cx + a.x * radius;
        const ay = cy - a.y * radius;
        const bx = cx + b.x * radius;
        const by = cy - b.y * radius;

        // Lift control point radially away from globe center for graceful orbital curve
        const midX = (a.x + b.x) * 0.5;
        const midY = (a.y + b.y) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        const midLen = Math.hypot(midX, midY, midZ) || 1;
        const lift = 1.24;
        const ctrlX = cx + (midX / midLen) * radius * lift;
        const ctrlY = cy - (midY / midLen) * radius * lift;

        const arcAlpha = Math.max(0.14, Math.min(0.45, ((a.z + b.z) * 0.5 + 0.55) * 0.42));
        ctx.strokeStyle = `rgba(${goldRgb}, ${arcAlpha.toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
        ctx.stroke();

        // Traveling light point along quadratic curve (static midpoint under reduced motion)
        const t = prefersReduced ? 0.5 : (frame * arc.speed + arc.phaseOffset) % 1;
        const mt = 1 - t;
        const px = mt * mt * ax + 2 * mt * t * ctrlX + t * t * bx;
        const py = mt * mt * ay + 2 * mt * t * ctrlY + t * t * by;

        if (!prefersReduced) {
          const glow = ctx.createRadialGradient(px, py, 0.4, px, py, 6.5);
          glow.addColorStop(0, "rgba(255, 248, 224, 0.95)");
          glow.addColorStop(0.45, `rgba(${goldRgb}, 0.45)`);
          glow.addColorStop(1, `rgba(${goldRgb}, 0)`);
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(px, py, 6.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#fff9ea";
          ctx.beginPath();
          ctx.arc(px, py, 1.7, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 7. Pulsing region endpoints + monospace region codes
      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      const pulsePhase = prefersReduced ? 0 : (frame * 0.022) % 1;

      for (let i = 0; i < regionUnits.length; i++) {
        const r = regionUnits[i];
        const p = rotateY(r.unit, rotY);
        if (p.z < -0.08) continue;

        const sx = cx + p.x * radius;
        const sy = cy - p.y * radius;
        const fade = Math.min(1, (p.z + 0.15) * 1.15);

        if (!prefersReduced) {
          const localPulse = (pulsePhase + i * 0.19) % 1;
          const ringR = 2.8 + localPulse * 7.5;
          const ringAlpha = (1 - localPulse) * 0.55 * fade;
          ctx.strokeStyle = `rgba(${mintRgb}, ${ringAlpha.toFixed(2)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = mint;
        ctx.globalAlpha = fade;
        ctx.beginPath();
        ctx.arc(sx, sy, 2.3, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = primary;
        ctx.fillText(r.code, sx + 7, sy + 3);
        ctx.globalAlpha = 1;
      }
    };

    const loop = () => {
      if (disposed || prefersReduced || !isVisible || document.hidden) return;
      rotY += 0.0014;
      frame += 1;

      renderFrame();
      rafId = requestAnimationFrame(loop);
    };

    const startIfAllowed = () => {
      cancelAnimationFrame(rafId);
      if (disposed) return;
      if (prefersReduced) {
        renderFrame();
      } else if (isVisible && !document.hidden) {
        rafId = requestAnimationFrame(loop);
      }
    };

    resize();
    renderFrame();
    startIfAllowed();

    const ro = new ResizeObserver(() => {
      resize();
      renderFrame();
    });
    ro.observe(canvas);

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible) startIfAllowed();
        else cancelAnimationFrame(rafId);
      },
      { threshold: 0.05 },
    );
    io.observe(canvas);

    const onVisibility = () => {
      if (!document.hidden) startIfAllowed();
      else cancelAnimationFrame(rafId);
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onMotionChange = (e: MediaQueryListEvent) => {
      prefersReduced = e.matches;
      startIfAllowed();
    };
    motionQuery.addEventListener("change", onMotionChange);

    const onMobileChange = (e: MediaQueryListEvent) => {
      isMobile = e.matches;
      rebuildGeometry();
      resize();
      renderFrame();
    };
    mobileQuery.addEventListener("change", onMobileChange);

    const mo = new MutationObserver(() => {
      palette = readGlobePalette();
      renderFrame();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-color-mode", "style"],
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery.removeEventListener("change", onMotionChange);
      mobileQuery.removeEventListener("change", onMobileChange);
    };
  }, [activeRegions, arcPairs]);

  return (
    <canvas
      ref={canvasRef}
      className={`block h-full w-full ${className}`}
      aria-hidden="true"
    />
  );
});