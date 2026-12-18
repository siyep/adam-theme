import { createGlobeSurface, toUnit, type Surface } from "./GlobeSurface";
import { GlobeMotion } from "./GlobeMotion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LazyModules, MapOutline, RegionSummary } from "../dstatus-theme";
import { getSdk, RegionIcon, useConfig, useStore } from "../sdk";

type MapMod = LazyModules["map"];

interface GlobeDot {
  lon: number;
  lat: number;
  code: string;
}

interface HitMarker {
  region: RegionSummary;
  label: string;
  code: string;
  x: number;
  y: number;
  z: number;
}

interface GlobePalette {
  hi: string;
  mid: string;
  edge: string;
  rim: string;
  grat: string;
  back: string;
  dot: string;
  dotActive: string;
  dotFocus: string;
  label: string;
  halo: string;
  arcTrack: string;
  arcBeam: string;
  arcTip: string;
  flatLand: string;
  flatBorder: string;
  flatActive: string;
}

let cachedMapMod: MapMod | null = null;
let cachedOutline: MapOutline | null = null;
let cachedGlobeDots: GlobeDot[] | null = null;
let loadPromise: Promise<{ mod: MapMod; outline: MapOutline; dots: GlobeDot[] } | null> | null =
  null;

function pointInRing(lon: number, lat: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 从官方世界轮廓一次性生成细腻均匀球面陆地点阵（~1100 点，耗时 < 12ms，永久缓存） */
function buildGlobeDots(outline: MapOutline): GlobeDot[] {
  const indexed = outline.countries.map((c) => {
    let minLon = 180;
    let maxLon = -180;
    let minLat = 90;
    let maxLat = -90;
    const polys: Array<{
      outer: Array<[number, number]>;
      holes: Array<Array<[number, number]>>;
      minLon: number;
      maxLon: number;
      minLat: number;
      maxLat: number;
    }> = [];
    for (const poly of c.polygons) {
      if (!poly.length || poly[0].length < 3) continue;
      let pMinLon = 180;
      let pMaxLon = -180;
      let pMinLat = 90;
      let pMaxLat = -90;
      for (const [lon, lat] of poly[0]) {
        if (lon < pMinLon) pMinLon = lon;
        if (lon > pMaxLon) pMaxLon = lon;
        if (lat < pMinLat) pMinLat = lat;
        if (lat > pMaxLat) pMaxLat = lat;
      }
      if (pMinLon < minLon) minLon = pMinLon;
      if (pMaxLon > maxLon) maxLon = pMaxLon;
      if (pMinLat < minLat) minLat = pMinLat;
      if (pMaxLat > maxLat) maxLat = pMaxLat;
      polys.push({
        outer: poly[0],
        holes: poly.slice(1),
        minLon: pMinLon,
        maxLon: pMaxLon,
        minLat: pMinLat,
        maxLat: pMaxLat
      });
    }
    return { code: c.code, minLon, maxLon, minLat, maxLat, polys };
  });

  const dots: GlobeDot[] = [];
  const latStep = 2.6;
  for (let lat = -58; lat <= 78; lat += latStep) {
    const cosLat = Math.max(0.24, Math.cos((lat * Math.PI) / 180));
    const lonStep = latStep / cosLat;
    const candidates = indexed.filter((c) => lat >= c.minLat && lat <= c.maxLat);
    if (!candidates.length) continue;
    for (let lon = -178; lon <= 178; lon += lonStep) {
      let hitCode: string | null = null;
      for (const c of candidates) {
        if (lon < c.minLon || lon > c.maxLon) continue;
        for (const p of c.polys) {
          if (lon < p.minLon || lon > p.maxLon || lat < p.minLat || lat > p.maxLat) continue;
          if (pointInRing(lon, lat, p.outer)) {
            const inHole = p.holes.some((h) => pointInRing(lon, lat, h));
            if (!inHole) {
              hitCode = c.code;
              break;
            }
          }
        }
        if (hitCode) break;
      }
      if (hitCode) dots.push({ lon, lat, code: hitCode });
    }
  }
  return dots;
}

function ensureMapData(): Promise<{ mod: MapMod; outline: MapOutline; dots: GlobeDot[] } | null> {
  if (cachedMapMod && cachedOutline && cachedGlobeDots) {
    return Promise.resolve({
      mod: cachedMapMod,
      outline: cachedOutline,
      dots: cachedGlobeDots
    });
  }
  if (loadPromise) return loadPromise;
  const ds = window.DStatusTheme;
  if (!ds || !ds.hasCapability("map")) return Promise.resolve(null);
  loadPromise = ds
    .load("map")
    .then(async (mod) => {
      const outline = await mod.outline();
      const dots = buildGlobeDots(outline);
      cachedMapMod = mod;
      cachedOutline = outline;
      cachedGlobeDots = dots;
      return { mod, outline, dots };
    })
    .catch(() => {
      loadPromise = null;
      return null;
    });
  return loadPromise;
}

function readGlobePalette(): GlobePalette {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    hi: v("--ds-globe-hi", "#ffffff"),
    mid: v("--ds-globe-mid", "#f4f4f5"),
    edge: v("--ds-globe-edge", "#e4e4e7"),
    rim: v("--ds-globe-rim", "rgba(161, 161, 170, 0.52)"),
    grat: v("--ds-globe-grat", "rgba(24, 24, 27, 0.055)"),
    back: v("--ds-globe-back", "rgba(24, 24, 27, 0.045)"),
    dot: v("--ds-globe-dot", "#a1a1aa"),
    dotActive: v("--ds-globe-dot-active", "#3f3f46"),
    dotFocus: v("--ds-globe-dot-focus", "#09090b"),
    label: v("--ds-globe-label", "#18181b"),
    halo: v("--ds-globe-halo", "rgba(255, 255, 255, 0.94)"),
    arcTrack: v("--ds-arc-track", "rgba(24, 24, 27, 0.16)"),
    arcBeam: v("--ds-arc-beam", "#10b981"),
    arcTip: v("--ds-arc-tip", "#047857"),
    flatLand: v("--ds-flat-land", "#f4f4f5"),
    flatBorder: v("--ds-flat-border", "rgba(24, 24, 27, 0.12)"),
    flatActive: v("--ds-flat-active", "#52525b")
  };
}

function regionDotColor(health: RegionSummary["health"]): string {
  if (health === "down") return "#f43f5e";
  if (health === "partial") return "#f59e0b";
  return "#10b981";
}

function regionCountText(r: RegionSummary): string {
  return r.online < r.total ? `${r.online}/${r.total}` : `${r.online}`;
}

/** 按经度环状串联真实地区骨干链路（避免单点硬拉或跨弧断线） */
function buildBackbonePairs<T extends { region: RegionSummary; code: string; coord: [number, number] }>(
  items: T[]
): Array<[T, T]> {
  if (items.length < 2) return [];
  const sorted = [...items].sort((a, b) => a.coord[0] - b.coord[0]);
  const pairs: Array<[T, T]> = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    pairs.push([sorted[i], sorted[i + 1]]);
  }
  if (sorted.length >= 3) {
    pairs.push([sorted[sorted.length - 1], sorted[0]]);
  }
  return pairs.slice(0, 7);
}

/** 绘制飞线基轨与动态流动脉冲尾迹 */
function drawArcTrackAndPulse(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number, number]>,
  phase: number,
  idx: number,
  isFocus: boolean,
  dimmed: boolean,
  animated: boolean,
  palette: GlobePalette
) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = palette.arcTrack;
  ctx.globalAlpha = dimmed ? 0.32 : isFocus ? 1 : 0.82;
  ctx.lineWidth = isFocus ? 1.15 : 0.85;
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
    else ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  if (animated) {
    const headT = (phase + idx * 0.21) % 1;
    const tailStart = Math.max(0, headT - 0.18);
    // 轨迹只采样一次，脉冲的首尾沿线段连续移动。
    let last = 1;
    while (last < pts.length && pts[last][2] < headT) last++;
    let first = last;
    while (first > 1 && pts[first - 1][2] > tailStart) first--;
    if (last < pts.length && headT >= pts[0][2]) {
      const at = (i: number, t: number, axis: 0 | 1) => {
        const a = pts[i - 1], b = pts[i];
        return a[axis] + (b[axis] - a[axis]) * Math.max(0, (t - a[2]) / (b[2] - a[2]));
      };
      const x = at(last, headT, 0), y = at(last, headT, 1);
      ctx.beginPath();
      ctx.moveTo(at(first, tailStart, 0), at(first, tailStart, 1));
      for (let i = first; i < last; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.lineTo(x, y);
      ctx.lineCap = "round";
      ctx.strokeStyle = palette.arcBeam;
      ctx.globalAlpha = dimmed ? 0.08 : isFocus ? 0.28 : 0.15;
      ctx.lineWidth = 3.4;
      ctx.stroke();

      ctx.globalAlpha = dimmed ? 0.2 : isFocus ? 0.95 : 0.82;
      ctx.lineWidth = isFocus ? 1.85 : 1.35;
      ctx.stroke();

      ctx.fillStyle = palette.arcTip;
      ctx.globalAlpha = dimmed ? 0.25 : 0.98;
      ctx.beginPath();
      ctx.arc(x, y, isFocus ? 2.6 : 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

type Caption = { label: string; font: string; dpr: number; width: number; image: HTMLCanvasElement };
type Captions = Map<string, Caption>;

// 每个地区仅保留当前读数的字图。配色变更整体失效，尺寸和文案变化按需替换。
function captionFor(cache: Captions, code: string, label: string, font: string, dpr: number, palette: GlobePalette) {
  const old = cache.get(code);
  if (old && old.label === label && old.font === font && old.dpr === dpr) return old;
  const image = old?.image ?? document.createElement("canvas");
  const ctx = image.getContext("2d")!;
  ctx.font = font;
  const width = ctx.measureText(label).width;
  image.width = Math.ceil((width + 8) * dpr);
  image.height = Math.ceil(24 * dpr);
  ctx.scale(dpr, dpr);
  ctx.font = font;
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.1;
  ctx.strokeStyle = palette.halo;
  ctx.strokeText(label, 4, 16);
  ctx.fillStyle = palette.label;
  ctx.fillText(label, 4, 16);
  const entry = { label, font, dpr, width, image };
  cache.set(code, entry);
  return entry;
}

/** 绘制节点信标与视口安全防碰撞标注（悬停/选中置顶，右近边与微遮右侧渐隐区自动避让） */
function drawMarkersAndLabels(
  ctx: CanvasRenderingContext2D,
  markers: HitMarker[],
  w: number,
  h: number,
  r: number,
  phase: number,
  animated: boolean,
  hoveredRegion: string | null,
  selectedRegions: string[],
  suppressIdleLabels: boolean,
  rightSafeInset: number,
  captions: Captions,
  dpr: number,
  palette: GlobePalette
) {
  const ordered = [...markers].sort((a, b) => {
    const aHot = a.code === hoveredRegion || selectedRegions.includes(a.code);
    const bHot = b.code === hoveredRegion || selectedRegions.includes(b.code);
    if (aHot !== bHot) return aHot ? 1 : -1;
    return a.region.total - b.region.total;
  });

  const labelPriority = [...markers].sort((a, b) => {
    const aHot = a.code === hoveredRegion || selectedRegions.includes(a.code);
    const bHot = b.code === hoveredRegion || selectedRegions.includes(b.code);
    if (aHot !== bHot) return aHot ? -1 : 1;
    return b.region.total - a.region.total;
  });

  const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const labelBoxHits = (box: { x1: number; y1: number; x2: number; y2: number }) =>
    placedLabels.some(
      (b) => !(box.x2 + 4 < b.x1 || box.x1 - 4 > b.x2 || box.y2 + 2 < b.y1 || box.y1 - 2 > b.y2)
    );

  // 第 1 轮：信标圆点与扩散涟漪
  ctx.save();
  ordered.forEach((m, idx) => {
    const active = hoveredRegion === m.code || selectedRegions.includes(m.code);
    const c = regionDotColor(m.region.health);

    if (animated) {
      const pulse = (phase * 1.35 + idx * 0.19) % 1;
      const pr = (active ? 6 : 4) + pulse * (r >= 130 ? 11 : 7.5);
      ctx.strokeStyle = c;
      ctx.globalAlpha = (1 - pulse) * 0.5;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(m.x, m.y, pr, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.globalAlpha = active ? 0.28 : 0.15;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(m.x, m.y, active ? 9 : 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(m.x, m.y, active ? 4.2 : r >= 120 ? 3.3 : 2.8, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
    ctx.strokeStyle = palette.halo;
    ctx.lineWidth = 1.35;
    ctx.stroke();
  });
  ctx.restore();

  // 第 2 轮：视口内绝不裁切文字标注
  const fs = r >= 165 ? 11 : r >= 100 ? 10 : 9.2;
  const font = `500 ${fs}px -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", sans-serif`;
  const maxIdle = r >= 150 ? 5 : r >= 92 ? 4 : 3;
  let idleCount = 0;

  for (const m of labelPriority) {
    const isHot = hoveredRegion === m.code || selectedRegions.includes(m.code);
    if (!isHot) {
      if (suppressIdleLabels || idleCount >= maxIdle) continue;
      if (m.z < 0.2 || m.y > h * 0.68 || m.y < 14 || m.x < 14 || m.x > w - rightSafeInset) continue;
    }

    const { width: lw, image } = captionFor(captions, m.code, m.label, font, dpr, palette);
    const lh = fs + 4;
    const right = w - rightSafeInset;
    const side = m.x + 8 + lw <= right ? 1 : -1;
    // 优先靠侧，标注碰撞时再尝试另一边、上方或下方。
    let left = 0, base = 0;
    let placed = false;
    for (let i = 0; i < 4; i++) {
      const dir = i === 0 ? side : -side;
      left = i < 2 ? (dir > 0 ? m.x + 8 : m.x - 8 - lw) : m.x - lw / 2;
      const top = i < 2 ? m.y - lh / 2 : i === 2 ? m.y - 10 - lh : m.y + 5;
      if (left < 6 || left + lw > right || top < 8 || top + lh > (isHot ? h - 8 : h * .72)) continue;
      const box = { x1: left, x2: left + lw, y1: top, y2: top + lh };
      if (labelBoxHits(box)) continue;
      placedLabels.push(box);
      base = i < 2 ? m.y + 3.5 : i === 2 ? m.y - 10 : m.y + 15;
      placed = true;
      break;
    }
    if (!placed) {
      if (!isHot) continue;
      left = Math.max(6, Math.min(right - lw, side > 0 ? m.x + 8 : m.x - 8 - lw));
      base = Math.max(16, Math.min(h - 8, m.y + 3.5));
      placedLabels.push({ x1: left, x2: left + lw, y1: base - lh, y2: base });
    }
    if (!isHot) idleCount++;
    ctx.drawImage(image, left - 4, base - 16, image.width / dpr, image.height / dpr);
  }
}

export type MapPanelVariant = "meridian" | "tablet-split" | "mobile-center" | "embedded";

/**
 * Retina 级 3D 点阵地球 + 2D 矢量世界地图 + 全宽居中地区快筛条：
 * - 球面与前景独立绘制（零 SVG DOM 数量膨胀、拖拽/自转零 React 重渲染）
 * - 3D 与 2D 自动适配各自天然高宽比；3D/2D 开关轻量浮于画幅角落，不挤占画幅高度
 * - 仅鼠标悬停显示角标（点选地区后不再常驻重复角标遮挡 2D 版图）
 */
export function WorldMapPanel({
  regions,
  selectedRegions,
  hoveredRegion,
  onHoverRegion,
  onToggleRegion,
  showRegionPills = true,
  suppressIdleLabels = false,
  variant = "embedded",
  viewMode: controlledViewMode,
  onViewModeChange,
  fadeBottom = true
}: {
  regions: RegionSummary[];
  selectedRegions: string[];
  hoveredRegion: string | null;
  onHoverRegion: (code: string | null) => void;
  onToggleRegion: (code: string) => void;
  showRegionPills?: boolean;
  suppressIdleLabels?: boolean;
  variant?: MapPanelVariant;
  viewMode?: "2d" | "3d";
  onViewModeChange?: (mode: "2d" | "3d") => void;
  fadeBottom?: boolean;
}) {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const features = useStore(ds.features);
  const colorMode = useStore(ds.colorMode);

  const [mapState, setMapState] = useState<{
    mod: MapMod;
    outline: MapOutline;
    dots: GlobeDot[];
  } | null>(() =>
    cachedMapMod && cachedOutline && cachedGlobeDots
      ? { mod: cachedMapMod, outline: cachedOutline, dots: cachedGlobeDots }
      : null
  );
  const [internalViewMode, setInternalViewMode] = useState<"2d" | "3d">(cfg.home.regionMap.view);

  useEffect(() => {
    setInternalViewMode(cfg.home.regionMap.view);
  }, [cfg.home.regionMap.view]);

  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (mode: "2d" | "3d") => {
    setInternalViewMode(mode);
    onViewModeChange?.(mode);
  };

  const captions = useRef<Captions>(new Map());
  const flatKey = useRef("");
  const context = useRef<CanvasRenderingContext2D | null>(null);
  const surfaceRef = useRef<HTMLCanvasElement>(null);
  const globe = useRef<Surface | null>(null);
  const [software, setSoftware] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paletteRef = useRef<GlobePalette | null>(null);
  const [motion] = useState(() => new GlobeMotion());
  const phaseRef = useRef(0);
  const markersRef = useRef<HitMarker[]>([]);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 0 });
  const invalidate = useRef<() => void>(() => {});
  const pointerOnCanvasRef = useRef(false);

  const mapVisible =
    cfg.home.regionMap.enabled && features["region-map"]?.availability === "ok";
  const pillsVisible = showRegionPills && cfg.home.region.enabled && regions.length > 0;

  useEffect(() => {
    if (!mapVisible) return;
    let alive = true;
    ensureMapData().then((res) => {
      if (alive && res) setMapState(res);
    });
    return () => {
      alive = false;
    };
  }, [mapVisible]);

  const activeRegionCodes = useMemo(
    () => new Set(regions.map((r) => r.code).filter((c): c is string => Boolean(c))),
    [regions]
  );

  const scene = useMemo(() => {
    if (!mapState) return null;
    const anchors = regions.flatMap((region) => {
      const code = region.code;
      const coord = code && mapState.mod.anchor(code);
      if (!code || !coord) return [];
      const label = `${fm.region(region, "short").text} ${regionCountText(region)}`;
      return [{ region, code, coord, label, unit: toUnit(...coord), x: 0, y: 0, z: 1 }];
    });
    const links = cfg.home.regionMap.arcs ? buildBackbonePairs(anchors).map(([src, dst]) => {
      const arc = viewMode === "3d" ? mapState.mod.arcPoints?.(src.coord, dst.coord, 28) : undefined;
      const points = arc?.map(([lon, lat], i) => {
        const t = i / Math.max(1, arc.length - 1);
        return { unit: toUnit(lon, lat), lift: Math.sin(Math.PI * t), t };
      });
      return { src, dst, points, path: [] as Array<[number, number, number]>, width: 0, height: 0 };
    }) : [];
    return { anchors, links };
  }, [regions, mapState, fm, cfg.home.regionMap.arcs, viewMode]);

  const paintKey = [hoveredRegion, ...selectedRegions, "|", ...activeRegionCodes].join(",");
  const snapshot = {
    selectedRegions,
    hoveredRegion,
    viewMode,
    variant,
    arcs: cfg.home.regionMap.arcs,
    suppressIdleLabels,
    mapState,
    activeRegionCodes,
    paintKey,
    scene
  };
  const latestRef = useRef(snapshot);
  latestRef.current = snapshot;

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    const snap = latestRef.current;
    if (!canvas || !snap.mapState || !snap.scene) return;
    const { w, h, dpr } = sizeRef.current;
    if (!w || !h) return;
    const ctx = context.current;
    if (!ctx) return;
    if (!paletteRef.current) paletteRef.current = readGlobePalette();
    const palette = paletteRef.current;
    const animated = !motion.reduced;
    const { mod, outline } = snap.mapState;
    const activeCodes = snap.activeRegionCodes;
    const focusCode =
      snap.hoveredRegion || snap.selectedRegions[snap.selectedRegions.length - 1] || null;
    const { anchors, links } = snap.scene;
    ctx.clearRect(0, 0, w, h);

    if (snap.viewMode === "3d" && mod.projectGlobe) {
      let cx = w / 2;
      let cy = h / 2;
      let r = Math.min(w, h) * 0.44;
      const latTilt = -6;
      const rightSafeInset = snap.variant === "tablet-split" ? 36 : 12;

      if (snap.variant === "meridian") {
        r = Math.min(w * 0.44, h * 0.455, 186);
        cx = w / 2;
        cy = r + 10;
      } else if (snap.variant === "tablet-split") {
        r = Math.min(w * 0.42, (h - 20) * 0.48, 174);
        cx = w - r * 0.8;
        cy = h - r - 12;
      } else if (snap.variant === "mobile-center") {
        r = w < 336 ? Math.min(w * 0.38, (h - 14) * 0.48, 102) : Math.min(w * 0.41, (h - 14) * 0.49, 134);
        cx = w / 2;
        cy = h - r - 9;
      } else {
        r = Math.min(w * 0.44, h * 0.44, 148);
        cx = w / 2;
        cy = r + 8;
      }

      motion.radius = r;
      const lng0 = motion.position.lng0;
      const lat0 = motion.position.lat0 + latTilt;
      const l = lng0 * Math.PI / 180;
      const p = lat0 * Math.PI / 180;
      const cl = Math.cos(l), sl = Math.sin(l), cp = Math.cos(p), sp = Math.sin(p);
      globe.current?.draw({ cx, cy, r, dpr, lng0, lat0, cl, sl, cp, sp }, palette, snap);

      for (const m of anchors) {
        const [x, y, z] = m.unit;
        const front = x * sl + z * cl;
        m.x = cx + r * (x * cl - z * sl);
        m.y = cy - r * (y * cp - front * sp);
        m.z = y * sp + front * cp;
      }
      if (snap.arcs) {
        links.forEach(({ src, dst, points: ptsRaw, path: pts }, idx) => {
          if (!ptsRaw) return;
          if (src.z <= 0.01 || dst.z <= 0.01) return;
          const chord = Math.hypot(dst.x - src.x, dst.y - src.y);
          if (chord < 12) return;
          const liftPeak = Math.min(0.17, (chord / (r * 2)) * 0.2);
          let count = 0;
          for (const point of ptsRaw) {
            const [x, y, z] = point.unit;
            const front = x * sl + z * cl;
            if (y * sp + front * cp <= -0.02) continue;
            const radius = r * (1 + point.lift * liftPeak);
            const out = (pts[count++] ??= [0, 0, 0]);
            out[0] = cx + radius * (x * cl - z * sl);
            out[1] = cy - radius * (y * cp - front * sp);
            out[2] = point.t;
          }
          pts.length = count;
          if (pts.length < 4) return;
          const isArcFocus =
            snap.hoveredRegion === src.code ||
            snap.hoveredRegion === dst.code ||
            snap.selectedRegions.includes(src.code) ||
            snap.selectedRegions.includes(dst.code);
          const dimmed = Boolean(snap.hoveredRegion || snap.selectedRegions.length) && !isArcFocus;
          drawArcTrackAndPulse(
            ctx,
            pts,
            phaseRef.current,
            idx,
            isArcFocus,
            dimmed,
            animated,
            palette
          );
        });
      }

      const visibleMarkers = anchors.filter((m) => m.z > 0.04);
      markersRef.current = visibleMarkers;

      drawMarkersAndLabels(
        ctx,
        visibleMarkers,
        w,
        h,
        r,
        phaseRef.current,
        animated,
        snap.hoveredRegion,
        snap.selectedRegions,
        snap.suppressIdleLabels,
        rightSafeInset,
        captions.current,
        dpr,
        palette
      );
    } else {
      // 2D 矢量世界轮廓图：保持自然全景长宽比，完全填充画幅不留大块黑边
      const flatView = mod.fitFlat ? mod.fitFlat(w, h) : null;
      const proj = (lon: number, lat: number): [number, number] =>
        flatView && mod.projectFlat
          ? mod.projectFlat(flatView, lon, lat)
          : mod.project(lon, lat, w, h);

      const surface = surfaceRef.current;
      const key = snap.paintKey;
      if (surface && flatKey.current !== key) {
        surface.width = canvas.width;
        surface.height = canvas.height;
        const ctx = surface.getContext("2d")!;
        ctx.scale(dpr, dpr);
        ctx.lineWidth = 0.65;
        for (const country of outline.countries) {
          const isFocus =
            focusCode === country.code || snap.selectedRegions.includes(country.code);
          const hasNodes = activeCodes.has(country.code);
          ctx.fillStyle = isFocus
            ? palette.flatActive
            : hasNodes
              ? palette.dot
              : palette.flatLand;
          ctx.strokeStyle = palette.flatBorder;
          for (const poly of country.polygons) {
            ctx.beginPath();
            for (const ring of poly) {
              if (ring.length < 2) continue;
              for (let i = 0; i < ring.length; i++) {
                const [px, py] = proj(ring[i][0], ring[i][1]);
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.closePath();
            }
            ctx.fill();
            ctx.stroke();
          }
        }
        flatKey.current = key;
      }

      const flatMarkers = anchors;
      for (const m of anchors) {
        [m.x, m.y] = proj(m.coord[0], m.coord[1]);
        m.z = 1;
      }
      if (snap.arcs) {
        links.forEach((link, idx) => {
          const { src, dst, path: pts } = link;
          const dist = Math.hypot(dst.x - src.x, dst.y - src.y);
          if (dist < 14 || Math.abs(dst.x - src.x) > w * 0.68) return;
          if (link.width !== w || link.height !== h) {
            link.width = w;
            link.height = h;
            pts.length = 0;
            const mx = (src.x + dst.x) / 2;
            const my = Math.max(8, (src.y + dst.y) / 2 - Math.min(38, Math.max(11, dist * 0.17)));
            const steps = 22;
            for (let k = 0; k <= steps; k++) {
              const t = k / steps;
              const u = 1 - t;
              const x = u * u * src.x + 2 * u * t * mx + t * t * dst.x;
              const y = u * u * src.y + 2 * u * t * my + t * t * dst.y;
              pts.push([x, y, t]);
            }
          }
          const isArcFocus =
            snap.hoveredRegion === src.code ||
            snap.hoveredRegion === dst.code ||
            snap.selectedRegions.includes(src.code) ||
            snap.selectedRegions.includes(dst.code);
          const dimmed = Boolean(snap.hoveredRegion || snap.selectedRegions.length) && !isArcFocus;
          drawArcTrackAndPulse(
            ctx,
            pts,
            phaseRef.current,
            idx,
            isArcFocus,
            dimmed,
            animated,
            palette
          );
        });
      }

      markersRef.current = flatMarkers;
      drawMarkersAndLabels(
        ctx,
        flatMarkers,
        w,
        h,
        Math.min(w, h) * 0.56,
        phaseRef.current,
        animated,
        snap.hoveredRegion,
        snap.selectedRegions,
        snap.suppressIdleLabels,
        12,
        captions.current,
        dpr,
        palette
      );
    }

  }, [motion]);

  // 同一显示帧合并数据、指针与布局更新。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mapVisible || !mapState) {
      motion.paused = false;
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = true;
    let raf = 0;
    let last = 0;

    const redraw = () => {
      if (raf || document.hidden || !visible || !sizeRef.current.w || !sizeRef.current.h) return;
      raf = requestAnimationFrame(tick);
    };
    function tick(now: number) {
      raf = 0;
      if (document.hidden || !visible) return;
      const dt = last ? Math.max(0, Math.min(80, now - last)) : 0;
      last = now;
      if (sizeRef.current.dpr !== Math.min(2.5, window.devicePixelRatio || 1)) measure();
      if (!motion.reduced) {
        if (viewMode === "3d") motion.advance(now, dt);
        phaseRef.current = (phaseRef.current + dt * 0.00032) % 20;
      }
      drawNow();
      if (!motion.reduced && (viewMode === "3d" || markersRef.current.length)) redraw();
    }
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      sizeRef.current = {
        w: Math.round(rect.width), h: Math.round(rect.height),
        dpr: Math.min(2.5, window.devicePixelRatio || 1)
      };
      const { w, h, dpr } = sizeRef.current;
      if (w && h) {
        const pw = Math.round(w * dpr);
        const ph = Math.round(h * dpr);
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
        context.current = canvas.getContext("2d");
        context.current?.setTransform(dpr, 0, 0, dpr, 0, 0);
        flatKey.current = "";
      }
      redraw();
    };
    const visibility = () => {
      if (!visible || document.hidden) {
        if (raf) cancelAnimationFrame(raf);
        raf = last = 0;
        motion.cancel();
        motion.paused = false;
      } else {
        motion.paused = canvas.closest("section")?.matches(":hover") ?? false;
        redraw();
      }
    };
    const preference = () => {
      motion.reduced = reduced.matches;
      if (motion.reduced) motion.cancel();
      last = 0;
      redraw();
    };
    const colors = () => {
      const palette = readGlobePalette();
      if (JSON.stringify(paletteRef.current) === JSON.stringify(palette)) return;
      paletteRef.current = palette;
      captions.current.clear();
      flatKey.current = "";
      redraw();
    };
    invalidate.current = redraw;
    const surface = surfaceRef.current;
    flatKey.current = "";
    if (surface && viewMode === "3d" && mapState.mod.projectGlobe) {
      globe.current = createGlobeSurface(surface, mapState.dots, software);
      if (!globe.current && !software) setSoftware(true);
    }
    const lost = () => {
      setSoftware(true);
    };
    surface?.addEventListener("webglcontextlost", lost);
    const io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      visibility();
    }) : null;
    io?.observe(canvas);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(canvas);
    const mo = new MutationObserver(colors);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-mode", "class", "style"] });
    window.addEventListener("resize", measure);
    document.addEventListener("visibilitychange", visibility);
    reduced.addEventListener("change", preference);
    preference();
    colors();
    measure();
    return () => {
      invalidate.current = () => {};
      surface?.removeEventListener("webglcontextlost", lost);
      globe.current?.destroy();
      globe.current = null;
      if (raf) cancelAnimationFrame(raf);
      io?.disconnect();
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("visibilitychange", visibility);
      reduced.removeEventListener("change", preference);
      motion.cancel();
      context.current = null;
      markersRef.current = [];
    };
  }, [mapVisible, mapState, viewMode, motion, drawNow, software]);

  useEffect(() => {
    invalidate.current();
  }, [regions, selectedRegions, hoveredRegion, variant, suppressIdleLabels, cfg.home.regionMap.arcs, colorMode]);

  const focusRegionOnGlobe = useCallback(
    (code: string) => {
      if (!mapVisible || viewMode !== "3d" || !mapState?.mod.projectGlobe) return;
      const coord = mapState.mod.anchor(code);
      if (!coord) return;
      motion.focus(coord[0], coord[1]);
      invalidate.current();
    },
    [viewMode, mapState, mapVisible, motion]
  );

  const focusCode = hoveredRegion || selectedRegions[selectedRegions.length - 1] || null;
  useEffect(() => {
    if (focusCode) focusRegionOnGlobe(focusCode);
  }, [focusCode, focusRegionOnGlobe]);

  const hitTestMarker = (clientX: number, clientY: number, maxDist = 16): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let nearest: string | null = null;
    let bestD = maxDist;
    for (const m of markersRef.current) {
      const d = Math.hypot(m.x - mx, m.y - my);
      if (d < bestD) {
        bestD = d;
        nearest = m.code;
      }
    }
    return nearest;
  };

  // 仅悬停显示地图角标；点击选中地区后底部筛选条与地图本身已亮起，不再常驻多余角标遮盖版图
  const activeHover = hoveredRegion
    ? regions.find((r) => r.code && r.code === hoveredRegion) ?? null
    : null;
  const can3d = Boolean(mapState?.mod.projectGlobe);

  if (!mapVisible && !pillsVisible) return null;

  const hudBadge = activeHover ? (
    <span className="ds-popover pointer-events-auto inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] text-zinc-700 dark:text-zinc-200 truncate shadow-xs">
      {cfg.home.regionMap.flags && <RegionIcon region={activeHover} size="xs" />}
      <span className="font-medium shrink-0">{fm.region(activeHover, "short").text}</span>
      <span className="tabular-nums shrink-0 text-zinc-500 dark:text-zinc-400">
        {activeHover.online}/{activeHover.total} 在线
      </span>
      {activeHover.network.latencyMs !== null && variant !== "mobile-center" && (
        <span className="tabular-nums shrink-0 text-zinc-500 dark:text-zinc-400">
          {fm.latency(activeHover.network.latencyMs).text}
        </span>
      )}
      {cfg.home.regionMap.speed &&
        activeHover.speed.in !== null &&
        variant === "meridian" && (
          <span className="tabular-nums shrink-0 text-zinc-500 dark:text-zinc-400">
            ↓ {fm.speed(activeHover.speed.in).text}
          </span>
        )}
    </span>
  ) : null;

  const modeSwitcher = can3d ? (
    <div className="pointer-events-auto inline-flex shrink-0 items-center gap-0.5 rounded-md border border-zinc-400/25 dark:border-white/10 bg-white/75 dark:bg-zinc-900/55 backdrop-blur-md p-0.5 text-[10px]">
      <button
        type="button"
        aria-pressed={viewMode === "3d"}
        onClick={() => setViewMode("3d")}
        className={`rounded px-1.5 py-0.5 leading-none transition-colors cursor-pointer ${
          viewMode === "3d"
            ? "bg-zinc-950/10 dark:bg-white/15 font-semibold text-zinc-950 dark:text-zinc-50"
            : "font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
        }`}
      >
        3D
      </button>
      <button
        type="button"
        aria-pressed={viewMode === "2d"}
        onClick={() => setViewMode("2d")}
        className={`rounded px-1.5 py-0.5 leading-none transition-colors cursor-pointer ${
          viewMode === "2d"
            ? "bg-zinc-950/10 dark:bg-white/15 font-semibold text-zinc-950 dark:text-zinc-50"
            : "font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
        }`}
      >
        2D
      </button>
    </div>
  ) : null;

  const isStage =
    variant === "meridian" || variant === "tablet-split" || variant === "mobile-center";

  const canvasBoxClass =
    variant === "meridian"
      ? viewMode === "3d"
        ? `${fadeBottom ? "ds-c-globe-mask" : ""} absolute -left-9 -right-9 -top-2 ${
            fadeBottom ? "-bottom-24" : "bottom-0"
          }`
        : "absolute inset-0"
      : variant === "tablet-split"
        ? viewMode === "3d"
          ? `${fadeBottom ? "ds-c-globe-mask-corner" : ""} absolute inset-0`
          : "absolute inset-0"
        : variant === "mobile-center"
          ? viewMode === "3d"
            ? `${fadeBottom ? "ds-c-globe-mask" : ""} absolute -left-1.5 -right-1.5 top-0 ${
                fadeBottom ? "-bottom-16" : "bottom-0"
              }`
            : "absolute inset-0"
          : "relative h-[184px] sm:h-[204px] w-full";

  return (
    <section
      aria-label="全球节点分布"
      className={`flex flex-col items-center ${isStage ? "relative h-full w-full" : ""}`}
      onPointerEnter={(e) => {
        motion.paused = e.pointerType !== "touch";
      }}
      onPointerLeave={() => {
        motion.paused = false;
        if (pointerOnCanvasRef.current) {
          pointerOnCanvasRef.current = false;
          onHoverRegion(null);
        }
      }}
    >
      {mapVisible && (
        <div
          className={`relative w-full ${isStage ? "h-full" : ""} ${
            cfg.home.regionMap.hideMobile ? "hidden sm:block" : ""
          }`}
        >
          {/* 轻透悬浮角标与 3D/2D 切换：不单独占整行高度挤压缩小下方地图 */}
          <div
            className={
              isStage
                ? `pointer-events-none absolute top-0 left-0 z-20 flex h-6 items-center gap-2 ${
                    variant === "tablet-split" && viewMode === "3d" ? "right-4 sm:right-6" : "right-0"
                  } justify-between`
                : "mb-1 flex h-5 items-center justify-between gap-2"
            }
          >
            <div className="min-w-0 flex-1">{hudBadge}</div>
            {modeSwitcher}
          </div>

          {!mapState ? (
            <div
              className={`flex items-center justify-center text-xs text-zinc-400 ${
                isStage ? "h-full min-h-[120px]" : "h-[184px] sm:h-[204px]"
              }`}
            >
              正在加载地理轮廓…
            </div>
          ) : (
            <div className={canvasBoxClass}>
              <canvas key={viewMode + software} ref={surfaceRef} aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-full w-full" />
              <canvas
                ref={canvasRef}
                role="img"
                aria-label={viewMode === "3d" ? "可拖拽 3D 点阵节点地球" : "2D 矢量节点分布图"}
                className={`relative block h-full w-full select-none ${viewMode === "3d" ? "touch-none cursor-grab active:cursor-grabbing" : "touch-pan-y"}`}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0 || motion.pointerId != null) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  e.currentTarget.style.cursor = "";
                  motion.down(e);
                }}
                onPointerMove={(e) => {
                  if (!e.isPrimary) return;
                  if (motion.pointerId != null) {
                    if (motion.pointerId !== e.pointerId) return;
                    motion.move(e, viewMode === "3d");
                    if (pointerOnCanvasRef.current && hoveredRegion) {
                      pointerOnCanvasRef.current = false;
                      onHoverRegion(null);
                    }
                    invalidate.current();
                    return;
                  }
                  if (e.pointerType === "touch") return;
                  pointerOnCanvasRef.current = true;
                  const hit = hitTestMarker(e.clientX, e.clientY);
                  if (hit !== hoveredRegion) onHoverRegion(hit);
                  e.currentTarget.style.cursor = hit ? "pointer" : "";
                }}
                onPointerUp={(e) => {
                  if (motion.pointerId !== e.pointerId) return;
                  if (motion.up(e, viewMode === "3d")) {
                    const hit = hitTestMarker(e.clientX, e.clientY, 18);
                    if (hit) onToggleRegion(hit);
                  }
                  invalidate.current();
                }}
                onPointerCancel={(e) => {
                  if (e.pointerId === motion.pointerId) motion.cancel();
                }}
                onLostPointerCapture={(e) => {
                  if (e.pointerId === motion.pointerId) motion.cancel();
                }}
                onMouseLeave={() => {
                  if (motion.pointerId != null) return;
                  pointerOnCanvasRef.current = false;
                  if (hoveredRegion) onHoverRegion(null);
                }}
              />
            </div>
          )}
        </div>
      )}

      {pillsVisible && (
        <div className="mt-2 w-full">
          <RegionFilterStrip
            regions={regions}
            selectedRegions={selectedRegions}
            hoveredRegion={hoveredRegion}
            onHoverRegion={(code) => {
              onHoverRegion(code);
              if (code) focusRegionOnGlobe(code);
            }}
            onToggleRegion={(code) => {
              focusRegionOnGlobe(code);
              onToggleRegion(code);
            }}
            centered
          />
        </div>
      )}
    </section>
  );
}

/** 全宽紧凑地区快筛条：<=8 个地区移动端亦优雅居中折叠两行，>8 个移动端保持单行顺滑横滑 */
export function RegionFilterStrip({
  regions,
  selectedRegions,
  hoveredRegion,
  onHoverRegion,
  onToggleRegion,
  centered = false,
  maxPills = 14
}: {
  regions: RegionSummary[];
  selectedRegions: string[];
  hoveredRegion: string | null;
  onHoverRegion: (code: string | null) => void;
  onToggleRegion: (code: string) => void;
  centered?: boolean;
  maxPills?: number;
}) {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const [expanded, setExpanded] = useState(false);

  const validRegions = useMemo(
    () => regions.filter((r): r is RegionSummary & { code: string } => Boolean(r.code)),
    [regions]
  );
  const visibleRegions = useMemo(() => {
    if (expanded || validRegions.length <= maxPills) return validRegions;
    const head = validRegions.slice(0, maxPills);
    const headCodes = new Set(head.map((r) => r.code));
    const extras = validRegions.filter(
      (r) => selectedRegions.includes(r.code) && !headCodes.has(r.code)
    );
    return [...head, ...extras];
  }, [validRegions, expanded, maxPills, selectedRegions]);
  const collapsedCount = Math.max(0, validRegions.length - visibleRegions.length);

  if (!cfg.home.region.enabled || validRegions.length === 0) return null;

  const wrapMobile = centered && visibleRegions.length <= 8;

  return (
    <nav
      aria-label="按地区筛选"
      className={`ds-no-scrollbar flex w-full items-center gap-1.5 ${
        wrapMobile
          ? "flex-wrap justify-center overflow-visible"
          : `overflow-x-auto sm:flex-wrap sm:overflow-visible ${
              centered ? "sm:justify-center" : "sm:justify-start"
            }`
      }`}
    >
      {visibleRegions.map((r) => {
        const code = r.code;
        const active = selectedRegions.includes(code);
        const hovered = hoveredRegion === code;
        const hasOffline = r.online < r.total;
        const allOffline = r.online === 0 && r.total > 0;
        return (
          <button
            key={code}
            type="button"
            onMouseEnter={() => onHoverRegion(code)}
            onMouseLeave={() => onHoverRegion(null)}
            onClick={() => onToggleRegion(code)}
            className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium transition-colors cursor-pointer ${
              active
                ? "border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                : hovered
                  ? "border-zinc-300 dark:border-zinc-700 bg-zinc-200/70 dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50"
                  : "border-transparent bg-zinc-100/80 dark:bg-zinc-900/90 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
            }`}
          >
            <RegionIcon region={r} size="xs" />
            <span>{fm.region(r, "short").text}</span>
            <span
              className={`tabular-nums font-medium ${
                active
                  ? "opacity-80"
                  : allOffline
                    ? "text-rose-600 dark:text-rose-400"
                    : hasOffline
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-zinc-400 dark:text-zinc-500"
              }`}
            >
              {regionCountText(r)}
            </span>
          </button>
        );
      })}
      {collapsedCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="inline-flex h-6 shrink-0 items-center rounded-md border border-zinc-200/80 dark:border-zinc-800 px-2 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
        >
          +{collapsedCount}
        </button>
      )}
      {expanded && validRegions.length > maxPills && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="inline-flex h-6 shrink-0 items-center rounded-md border border-zinc-200/80 dark:border-zinc-800 px-2 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
        >
          收起
        </button>
      )}
    </nav>
  );
}
