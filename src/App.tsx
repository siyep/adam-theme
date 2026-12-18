import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  getSdk,
  ResourceBanner,
  useConfig,
  useLayoutWidth,
  useResource,
  useStore,
  useThemeSettings
} from "./sdk";
import { AppearanceMenu } from "./components/AppearanceMenu";
import { SlidingNavThumb, useScrolledHeader } from "./components/ObsHelpers";
import { SdkIcon } from "./components/SdkIcon";
import { HomePage } from "./pages/HomePage";
import { SecondaryRoute } from "./SecondaryRoute";

function normalizePathname(href: string): string | null {
  try {
    const parsed = new URL(href, window.location.origin);
    if (parsed.origin !== window.location.origin) return null;
    return parsed.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
}

interface StarBatch {
  d: string;
  color: string;
  width: number;
  opacity: number;
}

interface LivingStarBatches {
  far: readonly StarBatch[];
  midA: readonly StarBatch[];
  midB: readonly StarBatch[];
  nearA: readonly StarBatch[];
  nearB: readonly StarBatch[];
}

interface MeteorTrack {
  id: number;
  className: string;
  style: CSSProperties;
}

const STAR_TONES = ["#ffe4b5", "#f0b35a", "#eee9df"] as const;
const CLOUD_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [255, 228, 181], // 0 香槟金 #ffe4b5
  [240, 179, 90],  // 1 琥珀金 #f0b35a
  [238, 233, 223], // 2 暖象牙白 #eee9df
  [205, 232, 220], // 3 淡薄荷银 #cde8dc
  [226, 174, 126], // 4 暖铜玫瑰金 #e2ae7e
  [196, 186, 234]  // 5 极淡星云紫银 #c4baea
];

const STATIC_CLOUD_W = 2400;
const STATIC_CLOUD_H = 1440;
const NEBULA_GRID_W = 300;
const NEBULA_GRID_H = 180;

/** 快速确定性 2D 网格哈希值噪声（五次 Hermite 平滑 + 八度旋转，杜绝网格轴向条纹与规则重复） */
function hash2D(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + 1442695041;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(grid: Float64Array, x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const i = (iy + 64) * 256 + ix + 128;
  const hit = ix >= -128 && ix < 127 && iy >= -64 && iy < 191;
  const a = hit ? grid[i] : hash2D(ix, iy);
  const b = hit ? grid[i + 1] : hash2D(ix + 1, iy);
  const c = hit ? grid[i + 256] : hash2D(ix, iy + 1);
  const d = hit ? grid[i + 257] : hash2D(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fractalNoise(grid: Float64Array, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = x;
  let py = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2D(grid, px, py);
    norm += amp;
    // 旋转 + 非整数倍频，彻底消除各向同性伪影与规则图案
    const nx = px * 1.62 - py * 1.22 + 11.7;
    const ny = px * 1.22 + py * 1.62 + 7.3;
    px = nx;
    py = ny;
    amp *= 0.51;
  }
  return sum / norm;
}

/**
 * 一次性绘制分形域扭曲星云 + 120,000 颗不规则随机游走团簇星空（无黑洞、无暗尘切口、无规则椭圆、无十字星）：
 * 1) 在 300x180 粗网格上用双层域扭曲 fBm 生成自然不规则的星云底雾与色温起伏，硬件双线性平滑放大至 2400x1440；
 *    中心区采用纯正向星云聚集包络，彻底去除暗尘带/暗核/中心空洞，确保中间是明亮通透的星云聚集而非黑洞；
 * 2) 28 组形态/大小/走向/密度/色温完全随机的分叉随机游走星团 + 3.6 万颗沿分形星云密度引导的银河微尘
 *    + 1.2 万颗中心柔和聚拢星雾 + 1.1 万颗深空底尘 + 3,000 颗抗锯齿圆锚星；
 * 3) 仅挂载绘制一次，零 RAF、零常驻 Canvas 重绘、零逐颗动画，单颗亮度压低保证前景文字清晰。
 */
function paintStaticStarCloud(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  // One paint only. Preserve the original double precision and out-of-grid hash.
  const grid = new Float64Array(256 * 256);
  for (let i = 0; i < grid.length; i++) grid[i] = hash2D((i & 255) - 128, (i >> 8) - 64);
  const fbm2D = (x: number, y: number, octaves: number) => fractalNoise(grid, x, y, octaves);

  const w = STATIC_CLOUD_W;
  const h = STATIC_CLOUD_H;
  const gw = NEBULA_GRID_W;
  const gh = NEBULA_GRID_H;

  // 第一阶段：计算 300x180 双层域扭曲分形星云场，并同步保留密度图供星点引导采样
  const densityGrid = new Float32Array(gw * gh);
  const off = document.createElement("canvas");
  off.width = gw;
  off.height = gh;
  const octx = off.getContext("2d");

  if (octx) {
    const nebImg = octx.createImageData(gw, gh);
    const nd = nebImg.data;

    for (let gy = 0; gy < gh; gy++) {
      const v = gy / (gh - 1);
      for (let gx = 0; gx < gw; gx++) {
        const u = gx / (gw - 1);

        // 双层域扭曲：让星云边缘撕裂、卷曲、自然交叠，绝无规则椭圆或对称感
        const qx = fbm2D(u * 2.5 + 1.9, v * 1.9 + 5.3, 3);
        const qy = fbm2D(u * 2.5 + 8.7, v * 1.9 + 2.4, 3);
        const rx = fbm2D(u * 3.1 + qx * 1.55 + 4.2, v * 2.3 + qy * 1.55 + 9.1, 3);
        const ry = fbm2D(u * 3.1 - qy * 1.45 + 12.6, v * 2.3 + qx * 1.45 + 3.8, 3);

        // 主分形云团与细丝纹理（0..1）
        const cloudA = fbm2D(u * 3.4 + rx * 1.35, v * 2.5 + ry * 1.35, 4);
        const cloudB = fbm2D(u * 5.2 - ry * 1.10 + 19.4, v * 3.8 + rx * 1.10 + 6.7, 3);
        const tempField = fbm2D(u * 2.3 + qy * 0.95 + 27.1, v * 1.8 - qx * 0.95 + 11.4, 3);
        const coolPocket = fbm2D(u * 2.9 - rx * 0.85 + 39.2, v * 2.2 + ry * 0.85 + 15.8, 3);

        // 中心高亮星云聚集包络（坐标先经域扭曲避免正圆/对称，且纯正向累加绝无中心空洞/黑洞）
        const wdu = u - 0.50 + (qx - 0.5) * 0.24;
        const wdv = v - 0.48 + (qy - 0.5) * 0.22;
        const coreFull = Math.exp(-(wdu * wdu * 3.2 + wdv * wdv * 4.5));
        // 斜向自然起伏的银河主走廊（无暗带切割）
        const diag = wdu * 0.48 + wdv * 0.84 + (rx - 0.5) * 0.28;
        const riverEnv = Math.exp(-(diag * diag) * 5.4) * (0.42 + 0.58 * Math.exp(-(wdu * wdu) * 1.3));
        const envelope = Math.min(1, 0.42 * coreFull + 0.64 * riverEnv + 0.14);

        // 团簇浓淡塑形：中段丝雾起伏 + 中心实心亮云
        const billow = Math.max(0, cloudA * 0.68 + cloudB * 0.32 - 0.18) / 0.82;
        const density = Math.min(1, envelope * (0.34 + 0.92 * billow * billow) + coreFull * 0.16 * cloudB);
        densityGrid[gy * gw + gx] = density;

        // 多色温星云雾（香槟暖金 / 琥珀蜜金 / 暖铜 / 极淡薄荷银 / 极淡深空紫银随分形场自然过渡）
        const warmMix = Math.max(0, Math.min(1, (tempField - 0.28) / 0.46));
        let cr = 232 + 23 * warmMix; // 232..255
        let cg = 166 + 58 * warmMix; // 166..224
        let cb = 92 + 86 * warmMix;  // 92..178

        if (coolPocket > 0.62) {
          const cm = Math.min(0.42, (coolPocket - 0.62) * 1.35);
          // 局部极克制冷色星云过渡，丰富宇宙色温层次
          const isMint = tempField > 0.48;
          const tr = isMint ? 136 : 174;
          const tg = isMint ? 206 : 156;
          const tb = isMint ? 178 : 228;
          cr = cr * (1 - cm) + tr * cm;
          cg = cg * (1 - cm) + tg * cm;
          cb = cb * (1 - cm) + tb * cm;
        }

        // 星云雾气透明度柔和克制（峰值 ~0.145），通透托底不糊前景
        const mistAlpha = Math.min(0.148, density * density * 0.125 + coreFull * cloudA * 0.042);
        const idx = (gy * gw + gx) << 2;
        nd[idx] = Math.round(cr);
        nd[idx + 1] = Math.round(cg);
        nd[idx + 2] = Math.round(cb);
        nd[idx + 3] = Math.round(mistAlpha * 255);
      }
    }

    octx.putImageData(nebImg, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(off, 0, 0, w, h);
  } else {
    ctx.clearRect(0, 0, w, h);
  }

  // 快速查询任意画布坐标处的分形星云密度
  const sampleDensity = (px: number, py: number): number => {
    const gx = Math.max(0, Math.min(gw - 1, Math.floor((px / w) * gw)));
    const gy = Math.max(0, Math.min(gh - 1, Math.floor((py / h) * gh)));
    return densityGrid[gy * gw + gx];
  };

  // 第二阶段：在分形星云雾气缓冲上一次性合批写入 120,000 颗不规则成团圆点星
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;

  let seed = 20261847;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 0.68;

  // 5 套随机色温星团调色方案（每组团簇随机择一，让星团之间有真实的冷暖差异）
  const pickPaletteColor = (profile: number): readonly [number, number, number] => {
    const r = rnd();
    if (profile === 0) {
      // 香槟暖金为主
      return r < 0.50 ? CLOUD_PALETTE[0] : r < 0.80 ? CLOUD_PALETTE[1] : r < 0.94 ? CLOUD_PALETTE[2] : CLOUD_PALETTE[4];
    }
    if (profile === 1) {
      // 象牙亮白 + 淡香槟（年轻疏散星团感）
      return r < 0.46 ? CLOUD_PALETTE[2] : r < 0.80 ? CLOUD_PALETTE[0] : r < 0.92 ? CLOUD_PALETTE[3] : CLOUD_PALETTE[1];
    }
    if (profile === 2) {
      // 琥珀铜金（厚重尘埃星云核感）
      return r < 0.46 ? CLOUD_PALETTE[1] : r < 0.74 ? CLOUD_PALETTE[4] : r < 0.92 ? CLOUD_PALETTE[0] : CLOUD_PALETTE[2];
    }
    if (profile === 3) {
      // 淡薄荷银点缀（冷暖对比星云）
      return r < 0.34 ? CLOUD_PALETTE[3] : r < 0.68 ? CLOUD_PALETTE[2] : r < 0.90 ? CLOUD_PALETTE[0] : CLOUD_PALETTE[1];
    }
    // 深空微紫银 + 香槟金（深空远景星团）
    return r < 0.28 ? CLOUD_PALETTE[5] : r < 0.64 ? CLOUD_PALETTE[0] : r < 0.88 ? CLOUD_PALETTE[2] : CLOUD_PALETTE[1];
  };

  // Source-over 透明混合并限制叠加上限（微尘封顶 0.54、锚星封顶 0.64），杜绝高密区糊白
  const blendPixel = (
    px: number,
    py: number,
    rgb: readonly [number, number, number],
    alpha: number,
    maxA: number
  ) => {
    if (px < 0 || px >= w || py < 0 || py >= h || alpha <= 0.004) return;
    const idx = (py * w + px) << 2;
    const da = data[idx + 3] / 255;
    if (da === 0) {
      data[idx] = rgb[0];
      data[idx + 1] = rgb[1];
      data[idx + 2] = rgb[2];
      data[idx + 3] = Math.round(Math.min(maxA, alpha) * 255);
      return;
    }
    const inv = 1 - alpha;
    const outA = Math.min(maxA, alpha + da * inv);
    if (outA <= 0) return;
    data[idx] = Math.round((rgb[0] * alpha + data[idx] * da * inv) / outA);
    data[idx + 1] = Math.round((rgb[1] * alpha + data[idx + 1] * da * inv) / outA);
    data[idx + 2] = Math.round((rgb[2] * alpha + data[idx + 2] * da * inv) / outA);
    data[idx + 3] = Math.round(outA * 255);
  };

  // 亚像素柔化微尘点（1x1 或极柔 2x2 圆点，零十字形）
  const plotMicroDust = (
    fx: number,
    fy: number,
    rgb: readonly [number, number, number],
    alpha: number,
    soft: boolean
  ) => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    if (!soft) {
      blendPixel(x0, y0, rgb, alpha, 0.54);
      return;
    }
    const tx = fx - x0;
    const ty = fy - y0;
    blendPixel(x0, y0, rgb, alpha * (1 - tx) * (1 - ty), 0.54);
    blendPixel(x0 + 1, y0, rgb, alpha * tx * (1 - ty), 0.54);
    blendPixel(x0, y0 + 1, rgb, alpha * (1 - tx) * ty, 0.54);
    blendPixel(x0 + 1, y0 + 1, rgb, alpha * tx * ty, 0.54);
  };

  // 极细抗锯齿圆星点（3x3 各向同性圆核，纯圆点无十字芒）
  const plotRoundStar = (fx: number, fy: number, rgb: readonly [number, number, number], alpha: number) => {
    const cx = Math.round(fx);
    const cy = Math.round(fy);
    blendPixel(cx, cy, rgb, alpha, 0.64);
    const edge = alpha * 0.30;
    const diag = alpha * 0.11;
    blendPixel(cx - 1, cy, rgb, edge, 0.60);
    blendPixel(cx + 1, cy, rgb, edge, 0.60);
    blendPixel(cx, cy - 1, rgb, edge, 0.60);
    blendPixel(cx, cy + 1, rgb, edge, 0.60);
    blendPixel(cx - 1, cy - 1, rgb, diag, 0.56);
    blendPixel(cx + 1, cy - 1, rgb, diag, 0.56);
    blendPixel(cx - 1, cy + 1, rgb, diag, 0.56);
    blendPixel(cx + 1, cy + 1, rgb, diag, 0.56);
  };

  /**
   * 分叉随机游走不规则星团生成器：
   * - 每次从锚点出发进行 6–14 步随机游走并带随机侧枝分叉，每节点拥有独立大小、扁率、倾角与权重；
   * - 由此自然形成弯月、丝带、卷须、多叶团块、疏散小星群等千变万化的形态，绝无千篇一律的规则椭圆。
   */
  const plotRandomWalkCluster = (
    startX: number,
    startY: number,
    totalStars: number,
    scale: number,
    paletteProfile: number,
    tightness: number,
    aMin: number,
    aSpan: number
  ) => {
    const knotCount = 6 + Math.floor(rnd() * 9); // 6..14 个不规则子节点
    const knots: Array<{
      x: number;
      y: number;
      rx: number;
      ry: number;
      cosR: number;
      sinR: number;
      weight: number;
    }> = [];

    let curX = startX;
    let curY = startY;
    let heading = rnd() * Math.PI * 2;
    let totalW = 0;

    for (let k = 0; k < knotCount; k++) {
      // 约 30% 概率从已有节点分叉出侧枝，制造非对称不规则星云触角
      if (k > 2 && rnd() < 0.30) {
        const branch = knots[Math.floor(rnd() * k)];
        curX = branch.x;
        curY = branch.y;
        heading += (rnd() - 0.5) * 2.4;
      } else if (k > 0) {
        heading += (rnd() - 0.5) * 1.45;
        const step = scale * (0.22 + rnd() * 0.58);
        curX += Math.cos(heading) * step;
        curY += Math.sin(heading) * step;
      }

      const baseR = scale * (0.28 + rnd() * 0.78);
      const stretch = 0.42 + rnd() * 1.95; // 扁率大跨度随机（从近圆到细长卷须）
      const rot = rnd() * Math.PI;
      const weight = 0.35 + rnd() * 1.45;
      totalW += weight;
      knots.push({
        x: curX,
        y: curY,
        rx: baseR * stretch,
        ry: baseR / Math.sqrt(stretch),
        cosR: Math.cos(rot),
        sinR: Math.sin(rot),
        weight
      });
    }

    let placed = 0;
    for (let k = 0; k < knots.length; k++) {
      const kn = knots[k];
      const quota =
        k === knots.length - 1
          ? Math.max(0, totalStars - placed)
          : Math.round((kn.weight / totalW) * totalStars);
      placed += quota;

      for (let i = 0; i < quota; i++) {
        const ang = rnd() * Math.PI * 2;
        const u = rnd();
        // 按团簇紧密度在紧密星核与蓬松星雾间随机变化
        const radial = 0.03 + (tightness > 0.5 ? u * u * 1.25 + u * 0.18 : u * 0.82 + u * u * 0.72);
        const lx = Math.cos(ang) * kn.rx * radial;
        const ly = Math.sin(ang) * kn.ry * radial;
        const x = kn.x + lx * kn.cosR - ly * kn.sinR;
        const y = kn.y + lx * kn.sinR + ly * kn.cosR;
        if (x < 2 || x > w - 3 || y < 2 || y > h - 3) continue;
        const falloff = 1 - Math.min(0.44, radial * 0.24);
        const v = rnd();
        const alpha = (aMin + v * v * aSpan) * falloff;
        plotMicroDust(x, y, pickPaletteColor(paletteProfile), alpha, i % 6 === 0);
      }
    }
  };

  // 1) 28 组完全随机不规则的分叉游走星团（共 58,000 颗：大小/形状/走向/密度/色温/位置各异、自然交叠）
  const clusterCount = 28;
  const rawWeights: number[] = [];
  let weightSum = 0;
  for (let c = 0; c < clusterCount; c++) {
    // 大中小跨度极大（有的小而密如疏散星团，有的大而松如翻涌星云）
    const wt = 0.35 + Math.pow(rnd(), 1.35) * 2.65;
    rawWeights.push(wt);
    weightSum += wt;
  }

  let clusterStarsUsed = 0;
  for (let c = 0; c < clusterCount; c++) {
    const quota =
      c === clusterCount - 1
        ? Math.max(0, 58000 - clusterStarsUsed)
        : Math.round((rawWeights[c] / weightSum) * 58000);
    clusterStarsUsed += quota;

    // 前 18 组自然偏重中部至中段银河区域（位置完全随机不对称），后 10 组散布于外围过渡区
    let sx: number;
    let sy: number;
    if (c < 18) {
      // 从分形星云亮区做轻度重要性抽样选锚点，让星团与亮雾自然咬合
      let bestX = w * (0.24 + rnd() * 0.52);
      let bestY = h * (0.20 + rnd() * 0.60);
      let bestD = sampleDensity(bestX, bestY);
      for (let tries = 0; tries < 3; tries++) {
        const tx = w * (0.18 + rnd() * 0.64);
        const ty = h * (0.16 + rnd() * 0.68);
        const td = sampleDensity(tx, ty);
        if (td > bestD) {
          bestX = tx;
          bestY = ty;
          bestD = td;
        }
      }
      sx = bestX;
      sy = bestY;
    } else {
      sx = w * (0.06 + rnd() * 0.88);
      sy = h * (0.06 + rnd() * 0.88);
    }

    const scale = 52 + rnd() * 195; // 半径跨度 52..247px
    const paletteProfile = Math.floor(rnd() * 5);
    const tightness = rnd();
    plotRandomWalkCluster(sx, sy, quota, scale, paletteProfile, tightness, 0.030, 0.088);
  }

  // 2) 分形星云场引导的银河丝雾星尘（36,000 颗：直接按域扭曲 fBm 密度重要性采样，无缝贴合每缕云丝，无暗洞）
  let guidedPlaced = 0;
  let guard = 0;
  while (guidedPlaced < 36000 && guard < 240000) {
    guard++;
    const x = 2 + rnd() * (w - 4);
    const y = 2 + rnd() * (h - 4);
    const d = sampleDensity(x, y);
    if (rnd() > d * d * 1.65 + 0.03) continue;
    const v = rnd();
    const alpha = (0.026 + v * v * 0.084) * (0.55 + d * 0.65);
    const profile = d > 0.52 ? (rnd() < 0.72 ? 0 : 2) : Math.floor(rnd() * 5);
    plotMicroDust(x, y, pickPaletteColor(profile), alpha, (guidedPlaced & 7) === 0);
    guidedPlaced++;
  }

  // 3) 中心明亮星云聚集微尘（12,000 颗：10 条交错随机游走细云丝穿梭画面中央，实心饱满绝无中心黑洞）
  for (let wisp = 0; wisp < 10; wisp++) {
    const wx = w * (0.30 + rnd() * 0.40);
    const wy = h * (0.28 + rnd() * 0.44);
    const wScale = 65 + rnd() * 135;
    const wProfile = wisp % 3 === 0 ? 1 : wisp % 3 === 1 ? 0 : 2;
    plotRandomWalkCluster(wx, wy, 1200, wScale, wProfile, rnd(), 0.028, 0.078);
  }

  // 4) 全天深空底衬微尘（11,000 颗均匀极微星点，边缘自然淡入暗空）
  for (let i = 0; i < 11000; i++) {
    const x = rnd() * (w - 2);
    const y = rnd() * (h - 2);
    const v = rnd();
    const alpha = 0.024 + v * v * 0.068;
    plotMicroDust(x, y, pickPaletteColor(i % 5), alpha, false);
  }

  // 5) 静态精细抗锯齿圆锚星（3,000 颗纯圆点星，65% 随分形星云亮区聚簇、35% 散落深空，零十字星）
  let anchorGuided = 0;
  let anchorGuard = 0;
  while (anchorGuided < 1950 && anchorGuard < 22000) {
    anchorGuard++;
    const x = 4 + rnd() * (w - 8);
    const y = 4 + rnd() * (h - 8);
    const d = sampleDensity(x, y);
    if (rnd() > d * 1.45 + 0.05) continue;
    const v = rnd();
    const alpha = 0.10 + v * v * 0.17;
    plotRoundStar(x, y, pickPaletteColor(anchorGuided % 4), alpha);
    anchorGuided++;
  }
  for (let i = anchorGuided; i < 3000; i++) {
    const x = 4 + rnd() * (w - 8);
    const y = 4 + rnd() * (h - 8);
    const v = rnd();
    const alpha = 0.095 + v * v * 0.16;
    plotRoundStar(x, y, pickPaletteColor(i % 5), alpha);
  }

  ctx.putImageData(img, 0, 0);
}

/**
 * 确定性三分层动态圆点星图（1,600 颗流动/闪烁圆点星，零十字星符号，合并为仅 18 个 <path> DOM 节点）：
 * - 与静态分形星云团簇（120,000 颗）合计 121,600 颗星辰；
 * - 中景闪烁团簇同样改为不规则随机游走子节点分布，摒弃对称规则椭圆，仅做容器级 GPU transform/opacity。
 */
const LIVING_STARS: LivingStarBatches = (() => {
  let seed = 20261849;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 0.68;

  const makeBucket = () => [
    { pts: [] as string[] },
    { pts: [] as string[] },
    { pts: [] as string[] }
  ];
  const pushDot = (buckets: { pts: string[] }[], x: number, y: number, tone: 0 | 1 | 2) => {
    buckets[tone].pts.push(`M${x.toFixed(1)} ${y.toFixed(1)}h.01`);
  };
  const flushBuckets = (
    buckets: { pts: string[] }[],
    width: number,
    opacity: number
  ): StarBatch[] =>
    buckets
      .map((b, tone) => ({
        d: b.pts.join(""),
        color: STAR_TONES[tone],
        width,
        opacity
      }))
      .filter((item) => item.d.length > 0);

  // 远景缓漂圆点星层（640 颗，不规则中部偏重 + 全天散落，6 条合并路径）
  const farFine = makeBucket();
  const farSoft = makeBucket();
  for (let i = 0; i < 640; i++) {
    let x: number;
    let y: number;
    if (i < 340) {
      const fx = 800 + gauss() * 440 + (rnd() - 0.5) * 180;
      const fy = 470 + gauss() * 270 + (rnd() - 0.5) * 140;
      x = Math.max(4, Math.min(1596, fx));
      y = Math.max(4, Math.min(956, fy));
    } else {
      x = rnd() * 1600;
      y = rnd() * 960;
    }
    const tone: 0 | 1 | 2 = rnd() < 0.38 ? 0 : rnd() < 0.76 ? 1 : 2;
    pushDot(i % 3 === 0 ? farSoft : farFine, x, y, tone);
  }

  // 中景闪烁星团圆点层（660 颗，14 组随机游走不规则小团，分 midA / midB 错相呼吸，6 条合并路径）
  const midABucket = makeBucket();
  const midBBucket = makeBucket();
  let midPlaced = 0;
  for (let c = 0; c < 14; c++) {
    const quota = c === 13 ? 660 - midPlaced : 32 + Math.floor(rnd() * 34);
    const actual = Math.min(quota, 660 - midPlaced);
    midPlaced += actual;
    let kx = c < 9 ? 360 + rnd() * 880 : 120 + rnd() * 1360;
    let ky = c < 9 ? 200 + rnd() * 540 : 90 + rnd() * 780;
    let ang = rnd() * Math.PI * 2;
    const subSteps = 4 + Math.floor(rnd() * 4);
    for (let s = 0; s < subSteps; s++) {
      const subN = s === subSteps - 1 ? actual - Math.floor(actual / subSteps) * s : Math.floor(actual / subSteps);
      const rSpan = 36 + rnd() * 92;
      const stretch = 0.5 + rnd() * 1.5;
      const rot = rnd() * Math.PI;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      for (let i = 0; i < subN; i++) {
        const a = rnd() * Math.PI * 2;
        const u = rnd();
        const rad = 0.08 + u * u * 1.15;
        const lx = Math.cos(a) * rSpan * stretch * rad;
        const ly = Math.sin(a) * (rSpan / stretch) * rad;
        const x = Math.max(10, Math.min(1590, kx + lx * cosR - ly * sinR));
        const y = Math.max(10, Math.min(950, ky + lx * sinR + ly * cosR));
        const tone: 0 | 1 | 2 = rnd() < 0.50 ? 0 : rnd() < 0.85 ? 1 : 2;
        pushDot((i + s) % 2 === 0 ? midABucket : midBBucket, x, y, tone);
      }
      ang += (rnd() - 0.5) * 1.7;
      kx += Math.cos(ang) * (28 + rnd() * 68);
      ky += Math.sin(ang) * (22 + rnd() * 54);
    }
  }

  // 近景呼吸圆点亮星（300 颗，纯圆点无任何十字闪光星，6 条合并路径）
  const nearABucket = makeBucket();
  const nearBBucket = makeBucket();
  for (let i = 0; i < 300; i++) {
    let x: number;
    let y: number;
    if (i < 165) {
      x = Math.max(14, Math.min(1586, 800 + gauss() * 380 + (rnd() - 0.5) * 120));
      y = Math.max(14, Math.min(946, 475 + gauss() * 230 + (rnd() - 0.5) * 90));
    } else {
      x = 14 + rnd() * 1572;
      y = 14 + rnd() * 932;
    }
    const tone: 0 | 1 | 2 = rnd() < 0.56 ? 0 : rnd() < 0.88 ? 1 : 2;
    pushDot(i % 2 === 0 ? nearABucket : nearBBucket, x, y, tone);
  }

  return {
    far: [
      ...flushBuckets(farFine, 0.88, 0.25),
      ...flushBuckets(farSoft, 1.14, 0.32)
    ],
    midA: flushBuckets(midABucket, 1.24, 0.42),
    midB: flushBuckets(midBBucket, 1.38, 0.38),
    nearA: flushBuckets(nearABucket, 1.56, 0.54),
    nearB: flushBuckets(nearBBucket, 1.74, 0.48)
  };
})();

/**
 * 确定性 64 轨四景深同辐射点流星雨（较 1.8.1 的 16 轨提升 4 倍轨道数、约 7.7 倍频次）：
 * - 8 近景主流星 + 16 中景香槟/薄荷/象牙流星 + 20 远景细微流星 + 20 深空丝雨流星；
 * - 全部纯 GPU transform/opacity 合成，辐射角统一 21.5°–25.5°，dy = dx * tan(angle) 严格贴合尾迹轴向。
 */
const METEOR_SHOWER: readonly MeteorTrack[] = (() => {
  let seed = 20261820;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  type TierSpec = {
    count: number;
    tierClass: string;
    wMin: number;
    wMax: number;
    dxMin: number;
    dxMax: number;
    durMin: number;
    durMax: number;
    peakMin: number;
    peakMax: number;
    topMin: number;
    topMax: number;
    leftMin: number;
    leftMax: number;
    mintProb: number;
    ivoryProb: number;
  };

  const tiers: readonly TierSpec[] = [
    // Tier 1：8 轨近景主流星（修长优雅，画面常驻 ~1 颗焦点划过）
    {
      count: 8,
      tierClass: "obs-meteor--hero",
      wMin: 168,
      wMax: 215,
      dxMin: 36,
      dxMax: 44,
      durMin: 6.8,
      durMax: 10.8,
      peakMin: 0.64,
      peakMax: 0.76,
      topMin: 2,
      topMax: 58,
      leftMin: 3,
      leftMax: 68,
      mintProb: 0.18,
      ivoryProb: 0.42
    },
    // Tier 2：16 轨中景流星（香槟金 / 薄荷清辉 / 象牙银白错落交织）
    {
      count: 16,
      tierClass: "obs-meteor--mid",
      wMin: 114,
      wMax: 156,
      dxMin: 28,
      dxMax: 37,
      durMin: 4.9,
      durMax: 8.9,
      peakMin: 0.42,
      peakMax: 0.56,
      topMin: 1,
      topMax: 70,
      leftMin: 2,
      leftMax: 76,
      mintProb: 0.24,
      ivoryProb: 0.50
    },
    // Tier 3：20 轨远景细微流星（低亮纵深雨幕）
    {
      count: 20,
      tierClass: "obs-meteor--far",
      wMin: 72,
      wMax: 108,
      dxMin: 21,
      dxMax: 29,
      durMin: 3.7,
      durMax: 7.3,
      peakMin: 0.25,
      peakMax: 0.35,
      topMin: 0,
      topMax: 80,
      leftMin: 0,
      leftMax: 84,
      mintProb: 0.16,
      ivoryProb: 0.38
    },
    // Tier 4：20 轨深空微丝雨流星（无 ::after 阴影，纯 1px 渐隐光针，极轻量级 GPU 合成，移动端自动隐藏）
    {
      count: 20,
      tierClass: "obs-meteor--deep",
      wMin: 46,
      wMax: 74,
      dxMin: 16,
      dxMax: 24,
      durMin: 2.9,
      durMax: 5.8,
      peakMin: 0.15,
      peakMax: 0.24,
      topMin: 0,
      topMax: 86,
      leftMin: 0,
      leftMax: 88,
      mintProb: 0.12,
      ivoryProb: 0.34
    }
  ];

  const tracks: MeteorTrack[] = [];
  let id = 1;
  for (const spec of tiers) {
    for (let i = 0; i < spec.count; i++) {
      const top = spec.topMin + ((i + rnd() * 0.78) / spec.count) * (spec.topMax - spec.topMin);
      const left = spec.leftMin + rnd() * (spec.leftMax - spec.leftMin);
      const width = Math.round(spec.wMin + rnd() * (spec.wMax - spec.wMin));
      const angleDeg = Number((21.5 + rnd() * 4.0).toFixed(1));
      const dx = Number((spec.dxMin + rnd() * (spec.dxMax - spec.dxMin)).toFixed(1));
      const dy = Number((dx * Math.tan((angleDeg * Math.PI) / 180)).toFixed(1));
      const dur = Number((spec.durMin + rnd() * (spec.durMax - spec.durMin)).toFixed(2));
      const delay = Number((-((i + rnd() * 0.85) / spec.count) * dur).toFixed(2));
      const peak = Number((spec.peakMin + rnd() * (spec.peakMax - spec.peakMin)).toFixed(2));

      const toneRoll = rnd();
      const toneClass =
        toneRoll < spec.mintProb
          ? " obs-meteor--mint"
          : toneRoll < spec.ivoryProb
            ? " obs-meteor--ivory"
            : "";

      tracks.push({
        id,
        className: `obs-meteor ${spec.tierClass}${toneClass}`,
        style: {
          top: `${top.toFixed(1)}%`,
          left: `${left.toFixed(1)}%`,
          width: `${width}px`,
          "--m-angle": `${angleDeg}deg`,
          "--m-dx": `${dx}vw`,
          "--m-dy": `${dy}vw`,
          "--m-dur": `${dur}s`,
          "--m-delay": `${delay}s`,
          "--m-peak": `${peak}`
        } as CSSProperties
      });
      id++;
    }
  }
  return tracks;
})();

/**
 * 零重渲染深空星辰云与流星雨背景舞台（React.memo 冻结）：
 * - 静态分形星云团簇层（<canvas className="obs-star-cloud">，双层域扭曲 fBm 星云雾 + 120,000 颗不规则游走星尘，仅挂载绘制一次、零 RAF / 零重绘 / 零动画）；
 * - 3 个流动闪烁圆点星层（1,600 颗，18 条合并 <path>，零十字星符号）纯 GPU transform/opacity 合成；
 * - 64 轨同辐射点四景深流星雨（纯 GPU transform/opacity，浅色与 reduced-motion 自动收敛）。
 */
const CosmosBackdrop = memo(function CosmosBackdrop() {
  const cloudCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = cloudCanvasRef.current;
    if (!canvas) return;
    const root = document.documentElement;
    const observer = new MutationObserver(draw);
    function draw() {
      if (root.dataset.colorMode !== "dark") return;
      observer.disconnect();
      paintStaticStarCloud(canvas!);
    }
    observer.observe(root, { attributes: true, attributeFilter: ["data-color-mode"] });
    draw();
    return () => observer.disconnect();
  }, []);

  return (
    <div className="obs-cosmos-stage" aria-hidden="true">
      <div className="obs-cosmos-nebula" />
      {/* 静态分形星云团簇层（双层域扭曲 fBm 星云雾 + 120,000 颗不规则成团圆点星尘，挂载一次性光栅化后零每帧开销） */}
      <canvas
        ref={cloudCanvasRef}
        className="obs-star-cloud"
        width={STATIC_CLOUD_W}
        height={STATIC_CLOUD_H}
      />
      {/* 远景缓漂圆点星层（640 颗，6 条合并路径，纯 GPU transform 慢漂移） */}
      <svg
        className="obs-star-layer obs-star-layer--far"
        viewBox="0 0 1600 960"
        preserveAspectRatio="xMidYMid slice"
        focusable="false"
      >
        {LIVING_STARS.far.map((b, idx) => (
          <path
            key={idx}
            d={b.d}
            fill="none"
            stroke={b.color}
            strokeWidth={b.width}
            strokeLinecap="round"
            strokeOpacity={b.opacity}
          />
        ))}
      </svg>
      {/* 中景闪烁星团圆点层（660 颗，6 条合并路径，GPU transform + 两组整层 opacity 呼吸） */}
      <svg
        className="obs-star-layer obs-star-layer--mid"
        viewBox="0 0 1600 960"
        preserveAspectRatio="xMidYMid slice"
        focusable="false"
      >
        <g className="obs-twinkle-a">
          {LIVING_STARS.midA.map((b, idx) => (
            <path
              key={idx}
              d={b.d}
              fill="none"
              stroke={b.color}
              strokeWidth={b.width}
              strokeLinecap="round"
              strokeOpacity={b.opacity}
            />
          ))}
        </g>
        <g className="obs-twinkle-b">
          {LIVING_STARS.midB.map((b, idx) => (
            <path
              key={idx}
              d={b.d}
              fill="none"
              stroke={b.color}
              strokeWidth={b.width}
              strokeLinecap="round"
              strokeOpacity={b.opacity}
            />
          ))}
        </g>
      </svg>
      {/* 近景呼吸圆点亮星层（300 颗纯圆点星，6 条合并路径，无十字星符号） */}
      <svg
        className="obs-star-layer obs-star-layer--near"
        viewBox="0 0 1600 960"
        preserveAspectRatio="xMidYMid slice"
        focusable="false"
      >
        <g className="obs-twinkle-c">
          {LIVING_STARS.nearA.map((b, idx) => (
            <path
              key={idx}
              d={b.d}
              fill="none"
              stroke={b.color}
              strokeWidth={b.width}
              strokeLinecap="round"
              strokeOpacity={b.opacity}
            />
          ))}
        </g>
        <g className="obs-twinkle-a">
          {LIVING_STARS.nearB.map((b, idx) => (
            <path
              key={idx}
              d={b.d}
              fill="none"
              stroke={b.color}
              strokeWidth={b.width}
              strokeLinecap="round"
              strokeOpacity={b.opacity}
            />
          ))}
        </g>
      </svg>
      {/* 64 轨同辐射点四景深流星雨 + 2 条轻盈柔光流线（纯 GPU transform/opacity，浅色与 reduced-motion 自动隐藏） */}
      <div className="obs-datastream-field">
        <span className="obs-stream-filament is-1" />
        <span className="obs-stream-filament is-2" />
        {METEOR_SHOWER.map((m) => (
          <span key={m.id} className={m.className} style={m.style} />
        ))}
      </div>
      <span className="obs-frame-corner is-tl" />
      <span className="obs-frame-corner is-tr" />
      <span className="obs-frame-corner is-bl" />
      <span className="obs-frame-corner is-br" />
    </div>
  );
});

/** 顶栏右上角 Colex 状态胶囊（● 10/10 在线 | ¥2,832.20 👁），严格使用真实 SDK overview 与 assetPreview */
function HeaderStatusCapsule() {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const conn = useStore(ds.connection);
  const features = useStore(ds.features);
  const ovRes = useResource(ds.overview);
  const assetRes = useResource(ds.assetPreview);
  const assetDisplay = useStore(ds.preferences.assetDisplay);
  const [masked, setMasked] = useState<boolean>(() => {
    try {
      return Boolean(ds.storage.get("assetMasked", false));
    } catch {
      return false;
    }
  });

  const toggleMask = () => {
    setMasked((prev) => {
      const next = !prev;
      try {
        ds.storage.set("assetMasked", next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const ov = ovRes.data;
  const showAsset = Boolean(
    cfg.home.assetPreview.visible &&
      features["asset-preview"]?.availability === "ok" &&
      assetRes.availability === "ok" &&
      assetRes.data &&
      assetRes.data.coverage !== "empty"
  );
  const assetData = showAsset ? assetRes.data : null;
  const assetAmount = assetData
    ? assetDisplay === "created"
      ? assetData.created
      : assetData.remaining
    : null;
  const assetText =
    assetData && assetAmount !== null
      ? fm.money(assetAmount, assetData.currency, cfg.home.assetPreview.digits ?? 2).text
      : null;

  const isOfflineConn = conn.state === "offline" || conn.state === "reconnecting";
  const hasOfflineNodes = Boolean(ov && ov.offline > 0);
  const dotClass = isOfflineConn
    ? "bg-rose-500"
    : hasOfflineNodes
      ? "bg-[var(--obs-gold)]"
      : "bg-[var(--obs-mint)]";

  if (!ov && conn.state === "idle") return null;

  return (
    <div className="obs-header-capsule inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
        {ov ? (
          <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            <strong className="font-semibold">{ov.online}</strong>
            <span className="text-zinc-400 dark:text-zinc-500">/{ov.total}</span>
            <span className="ml-1 font-sans text-[11px] text-zinc-500 dark:text-zinc-400">在线</span>
          </span>
        ) : (
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {isOfflineConn ? "重连中" : "实时"}
          </span>
        )}
      </span>

      {assetText && (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-300/70 dark:bg-zinc-700/70" />
          <span className="hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="font-mono font-medium tabular-nums text-[var(--obs-gold)]">
              {masked ? "¥•••••" : assetText}
            </span>
            <button
              type="button"
              onClick={toggleMask}
              title={masked ? "显示剩余价值" : "隐藏剩余价值"}
              aria-label={masked ? "显示剩余价值" : "隐藏剩余价值"}
              aria-pressed={masked}
              className="inline-flex h-4 w-4 items-center justify-center rounded text-zinc-400 hover:text-[var(--obs-gold)] transition-colors cursor-pointer"
            >
              {masked ? (
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 2l12 12M6.6 6.7A2 2 0 0 0 9.3 9.4M4.3 4.5C2.8 5.5 1.8 7 1.5 8c.9 2.6 3.4 4.5 6.5 4.5 1.1 0 2.1-.2 3-.7M7 3.6c.3-.1.7-.1 1-.1 3.1 0 5.6 1.9 6.5 4.5-.3.9-.9 1.8-1.6 2.5" />
                </svg>
              ) : (
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M1.5 8C2.4 5.4 4.9 3.5 8 3.5s5.6 1.9 6.5 4.5c-.9 2.6-3.4 4.5-6.5 4.5S2.4 10.6 1.5 8Z" />
                  <circle cx="8" cy="8" r="2" />
                </svg>
              )}
            </button>
          </span>
        </>
      )}
    </div>
  );
}

const DEFAULT_THEME_ACCENTS = new Set(["#f0b35a", "#d4af63"]);

export function App() {
  const ds = getSdk();
  const configRes = useResource(ds.configuration);
  const cfg = configRes.data ?? ds.config;
  const settings = useThemeSettings();
  const { effective: layoutWidth, resetOverride } = useLayoutWidth();
  const route = useStore(ds.router.route);
  const conn = useStore(ds.connection);
  const headerRef = useRef<HTMLElement>(null);
  const desktopNavRef = useRef<HTMLElement>(null);

  useScrolledHeader({ headerRef });

  useEffect(() => {
    const raw = settings.accentColor?.trim() ?? "";
    // 主题默认琥珀金交由 CSS 按暗/浅色自动切换（暗 #f0b35a / 浅 #855a14 >= 5.51:1 AA）
    if (raw && !DEFAULT_THEME_ACCENTS.has(raw.toLowerCase())) {
      document.documentElement.style.setProperty("--ds-accent", raw);
    } else {
      document.documentElement.style.removeProperty("--ds-accent");
    }
  }, [settings.accentColor]);

  const prevSchemaWidthRef = useRef(settings.layoutWidth);
  useEffect(() => {
    if (prevSchemaWidthRef.current !== settings.layoutWidth) {
      prevSchemaWidthRef.current = settings.layoutWidth;
      resetOverride();
    }
  }, [settings.layoutWidth, resetOverride]);

  const isStandalone = route.layout === "standalone";
  const shellMaxW =
    layoutWidth === "focused"
      ? "max-w-7xl"
      : layoutWidth === "full"
        ? "max-w-[2560px]"
        : route.page === "network-quality"
          ? "max-w-[max(96rem,calc(100%-8rem))]"
          : isStandalone
            ? "max-w-[1440px]"
            : "max-w-[96rem]";
  const shellPadX =
    layoutWidth === "full" ? "px-3 sm:px-5 lg:px-7" : "px-3 sm:px-5 lg:px-6";

  const adminHref = cfg.viewer.adminHref || "/admin";
  const logoutHref = cfg.viewer.logoutHref || "/logout";
  const currentPath = normalizePathname(route.url);

  const renderPage = () => {
    if (route.page === "home" && cfg.pages.includes("home")) return <HomePage />;
    if (
      (route.page === "node" && route.params.sid && cfg.pages.includes("node")) ||
      (route.page === "network-quality" && cfg.pages.includes("network-quality")) ||
      (route.page === "service-status" && cfg.pages.includes("service-status"))
    ) {
      return <SecondaryRoute key={route.page} route={route} />;
    }
    return (
      <ResourceBanner
        title="页面未找到或暂不可访问"
        detail="该地址不存在或当前身份无权访问。"
        actionLabel={isStandalone ? "返回服务状态" : "返回首页"}
        onRetry={() => ds.router.navigate(ds.router.href(isStandalone ? "service-status" : "home"))}
      />
    );
  };

  const showFooter = isStandalone
    ? cfg.branding.showDStatusLink
    : cfg.footer.showFooter !== false || cfg.branding.showDStatusLink;

  return (
    <div className="relative min-h-screen flex flex-col text-zinc-950 dark:text-zinc-50">
      {/* 暖黑 12.16 万颗分形域扭曲星云与随机游走不规则星团背景（无黑洞、无十字星，独立 memo 组件） */}
      <CosmosBackdrop />

      {/* 顶栏：z-40 高不透明靛蓝底（杜绝滚动透影）+ 底部常显琥珀-靛蓝流光线；独立单页模式只展示服务状态专属页头 */}
      <header
        ref={headerRef}
        className={`ds-header-bar ${cfg.navigation.scroll === "fixed" && !isStandalone ? "sticky top-0 z-40" : "relative z-40"} border-b`}
      >
        <div className={`mx-auto flex h-14 w-full ${shellMaxW} items-center justify-between gap-3 ${shellPadX}`}>
          {isStandalone ? (
            <a
              href={ds.router.href("service-status")}
              className="flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: "var(--ds-accent)" }}
              />
              <span className="truncate">{cfg.serviceStatus.siteName || cfg.site.name} 服务状态</span>
            </a>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-5">
              <a
                href={cfg.navigation.logoHref}
                className="flex max-w-full shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 sm:max-w-2/5"
              >
                {cfg.site.logoUrl ? (
                  <img
                    src={cfg.site.logoUrl}
                    alt={cfg.site.name}
                    width={22}
                    height={22}
                    className="h-5.5 w-5.5 rounded object-contain"
                  />
                ) : (
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: "var(--ds-accent)" }}
                  />
                )}
                <span className="truncate max-w-[10rem] sm:max-w-none">
                  {cfg.site.name || "DStatus"}
                </span>
              </a>

              <nav
                ref={desktopNavRef}
                aria-label="主导航"
                className="obs-desktop-nav ds-no-scrollbar relative hidden items-center gap-1 overflow-x-auto sm:flex"
              >
                <SlidingNavThumb containerRef={desktopNavRef} activeKey={currentPath ?? route.page} />
                {cfg.navigation.items.map((item) => {
                  const itemPath = normalizePathname(item.href);
                  const active = Boolean(currentPath && itemPath && currentPath === itemPath);
                  return (
                    <a
                      key={item.id}
                      href={item.href}
                      target={item.newWindow ? "_blank" : undefined}
                      rel={item.newWindow ? "noopener noreferrer" : undefined}
                      aria-current={active ? "page" : undefined}
                      className={`relative z-[1] inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "obs-nav-active text-[var(--obs-gold)]"
                          : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900/70 hover:text-zinc-950 dark:hover:text-zinc-100"
                      }`}
                    >
                      {item.icon && <SdkIcon name={item.icon} size={13} className="opacity-75" />}
                      <span>{item.label}</span>
                    </a>
                  );
                })}
              </nav>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2">
            {!isStandalone && <HeaderStatusCapsule />}
            <AppearanceMenu />
            {!isStandalone && cfg.viewer.signedIn && (
              <>
                <a
                  href={adminHref}
                  data-reload=""
                  className="hidden sm:inline-flex h-8 items-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
                >
                  管理后台
                </a>
                <a
                  href={logoutHref}
                  data-reload=""
                  className="hidden sm:inline-flex h-8 items-center rounded-lg px-2 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                >
                  退出
                </a>
              </>
            )}
            {!isStandalone && !cfg.viewer.signedIn && cfg.viewer.canLogin && (
              <a
                href={cfg.viewer.loginHref}
                data-reload=""
                className="hidden sm:inline-flex h-8 items-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
              >
                登录
              </a>
            )}
          </div>
        </div>

        {/* 移动端完整导航（Obsidian 分段胶囊条 + 登录/后台入口） */}
        {!isStandalone && (cfg.navigation.items.length > 0 || cfg.viewer.signedIn || cfg.viewer.canLogin) && (
          <nav
            aria-label="移动导航"
            className="flex sm:hidden items-center gap-2 border-t border-zinc-200/70 dark:border-zinc-800/80 px-3 py-1.5"
          >
            <div className="obs-mobile-nav-track ds-no-scrollbar @container flex min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-lg p-0.5">
              {cfg.navigation.items.map((item) => {
                const itemPath = normalizePathname(item.href);
                const active = Boolean(currentPath && itemPath && currentPath === itemPath);
                return (
                  <a
                    key={`m-${item.id}`}
                    href={item.href}
                    target={item.newWindow ? "_blank" : undefined}
                    rel={item.newWindow ? "noopener noreferrer" : undefined}
                    aria-current={active ? "page" : undefined}
                    className={`inline-flex flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium @max-[13.5rem]:px-1 ${
                      active
                        ? "obs-pill--active font-semibold"
                        : "text-zinc-600 dark:text-zinc-400"
                    }`}
                  >
                    {item.icon && <SdkIcon name={item.icon} size={12} className="opacity-70 @max-[16.5rem]:hidden" />}
                    <span>{item.label}</span>
                  </a>
                );
              })}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {cfg.viewer.signedIn ? (
                <>
                  <a
                    href={adminHref}
                    data-reload=""
                    className="whitespace-nowrap rounded-md border border-zinc-200 dark:border-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    后台
                  </a>
                  <a
                    href={logoutHref}
                    data-reload=""
                    className="whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                  >
                    退出
                  </a>
                </>
              ) : cfg.viewer.canLogin ? (
                <a
                  href={cfg.viewer.loginHref}
                  data-reload=""
                  className="whitespace-nowrap rounded-md border border-zinc-200 dark:border-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                >
                  登录
                </a>
              ) : null}
            </div>
          </nav>
        )}

        {/* 顶栏底缘常显深靛-琥珀流光线（纯 CSS transform GPU 合成，零布局重排） */}
        <div className="obs-header-beam-wrap" aria-hidden="true">
          <span className="obs-header-beam" />
        </div>
      </header>

      {/* 断线提醒浮条：不占位避免触发主内容布局抖动（CLS=0），保留旧数据不清空 */}
      {(conn.state === "reconnecting" || conn.state === "offline") && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-amber-500/30 bg-amber-50/95 dark:bg-amber-950/95 px-4 py-2.5 text-center text-xs font-medium text-amber-800 dark:text-amber-200 shadow-lg backdrop-blur-md"
        >
          {conn.state === "offline"
            ? "与主控的实时连接已中断，当前展示为最后一次成功接收的数据。"
            : "实时通道正在重连，恢复后将自动刷新最新状态。"}
        </div>
      )}

      {/* 主内容区：仅在路由视图过渡期间挂局部槽位，锁死顶栏与导航静止不动 */}
      <main
        data-ds-main=""
        className={`@container/main mx-auto w-full ${shellMaxW} flex-1 ${shellPadX} py-5 sm:py-6`}
      >
        {renderPage()}
      </main>

      {/* 页脚：遵循 showFooter、站点自定义链接/图标、版本号与 branding.showDStatusLink */}
      {showFooter && (
        <footer className="border-t border-zinc-200/80 dark:border-zinc-800/80 py-6">
          <div className={`mx-auto flex w-full ${shellMaxW} flex-col gap-3 ${shellPadX} text-xs text-zinc-500 dark:text-zinc-400 sm:flex-row sm:items-center sm:justify-between`}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {!isStandalone && cfg.footer.showFooter !== false && (
                <a
                  href={cfg.site.url || "/"}
                  className="font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors"
                >
                  {cfg.site.name || "DStatus"}
                </a>
              )}
              {!isStandalone && cfg.footer.showFooter !== false && cfg.footer.customText && (
                <span className="whitespace-pre-line">{cfg.footer.customText}</span>
              )}
              {!isStandalone &&
                cfg.footer.showFooter !== false &&
                cfg.footer.links.map((link) => (
                  <a
                    key={`${link.text}-${link.url}`}
                    href={link.url}
                    target={link.newWindow ? "_blank" : undefined}
                    rel={link.newWindow ? "noopener noreferrer" : undefined}
                    className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    {link.icon && <SdkIcon name={link.icon} size={12} className="opacity-70" />}
                    <span>{link.text}</span>
                  </a>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {!isStandalone &&
                cfg.footer.showFooter !== false &&
                cfg.footer.showGithub &&
                cfg.footer.githubUrl && (
                  <a
                    href={cfg.footer.githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    GitHub
                  </a>
                )}
              {!isStandalone &&
                cfg.footer.showFooter !== false &&
                cfg.footer.showVersion &&
                cfg.site.version && (
                  <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                    v{cfg.site.version}
                  </span>
                )}
              {cfg.branding.showDStatusLink && (
                <a
                  href={cfg.branding.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors"
                >
                  Powered by {cfg.branding.text}
                </a>
              )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
