import { useRef, useEffect, type CSSProperties } from "react";
import styles from "./night.css?inline";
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
  [240, 179, 90], // 1 琥珀金 #f0b35a
  [238, 233, 223], // 2 暖象牙白 #eee9df
  [205, 232, 220], // 3 淡薄荷银 #cde8dc
  [226, 174, 126], // 4 暖铜玫瑰金 #e2ae7e
  [196, 186, 234], // 5 极淡星云紫银 #c4baea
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
function* paintStaticStarCloud(canvas: HTMLCanvasElement) {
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
      if ((gy & 3) === 0) yield;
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
        const cloudB = fbm2D(u * 5.2 - ry * 1.1 + 19.4, v * 3.8 + rx * 1.1 + 6.7, 3);
        const tempField = fbm2D(u * 2.3 + qy * 0.95 + 27.1, v * 1.8 - qx * 0.95 + 11.4, 3);
        const coolPocket = fbm2D(u * 2.9 - rx * 0.85 + 39.2, v * 2.2 + ry * 0.85 + 15.8, 3);

        // 中心高亮星云聚集包络（坐标先经域扭曲避免正圆/对称，且纯正向累加绝无中心空洞/黑洞）
        const wdu = u - 0.5 + (qx - 0.5) * 0.24;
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
        let cb = 92 + 86 * warmMix; // 92..178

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
      return r < 0.5
        ? CLOUD_PALETTE[0]
        : r < 0.8
          ? CLOUD_PALETTE[1]
          : r < 0.94
            ? CLOUD_PALETTE[2]
            : CLOUD_PALETTE[4];
    }
    if (profile === 1) {
      // 象牙亮白 + 淡香槟（年轻疏散星团感）
      return r < 0.46
        ? CLOUD_PALETTE[2]
        : r < 0.8
          ? CLOUD_PALETTE[0]
          : r < 0.92
            ? CLOUD_PALETTE[3]
            : CLOUD_PALETTE[1];
    }
    if (profile === 2) {
      // 琥珀铜金（厚重尘埃星云核感）
      return r < 0.46
        ? CLOUD_PALETTE[1]
        : r < 0.74
          ? CLOUD_PALETTE[4]
          : r < 0.92
            ? CLOUD_PALETTE[0]
            : CLOUD_PALETTE[2];
    }
    if (profile === 3) {
      // 淡薄荷银点缀（冷暖对比星云）
      return r < 0.34
        ? CLOUD_PALETTE[3]
        : r < 0.68
          ? CLOUD_PALETTE[2]
          : r < 0.9
            ? CLOUD_PALETTE[0]
            : CLOUD_PALETTE[1];
    }
    // 深空微紫银 + 香槟金（深空远景星团）
    return r < 0.28
      ? CLOUD_PALETTE[5]
      : r < 0.64
        ? CLOUD_PALETTE[0]
        : r < 0.88
          ? CLOUD_PALETTE[2]
          : CLOUD_PALETTE[1];
  };

  // Source-over 透明混合并限制叠加上限（微尘封顶 0.54、锚星封顶 0.64），杜绝高密区糊白
  const blendPixel = (
    px: number,
    py: number,
    rgb: readonly [number, number, number],
    alpha: number,
    maxA: number,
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
    soft: boolean,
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
    const edge = alpha * 0.3;
    const diag = alpha * 0.11;
    blendPixel(cx - 1, cy, rgb, edge, 0.6);
    blendPixel(cx + 1, cy, rgb, edge, 0.6);
    blendPixel(cx, cy - 1, rgb, edge, 0.6);
    blendPixel(cx, cy + 1, rgb, edge, 0.6);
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
    aSpan: number,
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
      if (k > 2 && rnd() < 0.3) {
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
        weight,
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
    yield;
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
      let bestY = h * (0.2 + rnd() * 0.6);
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
    plotRandomWalkCluster(sx, sy, quota, scale, paletteProfile, tightness, 0.03, 0.088);
  }

  // 2) 分形星云场引导的银河丝雾星尘（36,000 颗：直接按域扭曲 fBm 密度重要性采样，无缝贴合每缕云丝，无暗洞）
  let guidedPlaced = 0;
  let guard = 0;
  while (guidedPlaced < 36000 && guard < 240000) {
    guard++;
    if ((guard & 2047) === 0) yield;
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
    yield;
    const wx = w * (0.3 + rnd() * 0.4);
    const wy = h * (0.28 + rnd() * 0.44);
    const wScale = 65 + rnd() * 135;
    const wProfile = wisp % 3 === 0 ? 1 : wisp % 3 === 1 ? 0 : 2;
    plotRandomWalkCluster(wx, wy, 1200, wScale, wProfile, rnd(), 0.028, 0.078);
  }

  // 4) 全天深空底衬微尘（11,000 颗均匀极微星点，边缘自然淡入暗空）
  for (let i = 0; i < 11000; i++) {
    if ((i & 1023) === 0) yield;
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
    if ((anchorGuard & 1023) === 0) yield;
    const x = 4 + rnd() * (w - 8);
    const y = 4 + rnd() * (h - 8);
    const d = sampleDensity(x, y);
    if (rnd() > d * 1.45 + 0.05) continue;
    const v = rnd();
    const alpha = 0.1 + v * v * 0.17;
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

  const makeBucket = () => [{ pts: [] as string[] }, { pts: [] as string[] }, { pts: [] as string[] }];
  const pushDot = (buckets: { pts: string[] }[], x: number, y: number, tone: 0 | 1 | 2) => {
    buckets[tone].pts.push(`M${x.toFixed(1)} ${y.toFixed(1)}h.01`);
  };
  const flushBuckets = (buckets: { pts: string[] }[], width: number, opacity: number): StarBatch[] =>
    buckets
      .map((b, tone) => ({
        d: b.pts.join(""),
        color: STAR_TONES[tone],
        width,
        opacity,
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
      const subN =
        s === subSteps - 1 ? actual - Math.floor(actual / subSteps) * s : Math.floor(actual / subSteps);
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
        const tone: 0 | 1 | 2 = rnd() < 0.5 ? 0 : rnd() < 0.85 ? 1 : 2;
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
    far: [...flushBuckets(farFine, 0.88, 0.25), ...flushBuckets(farSoft, 1.14, 0.32)],
    midA: flushBuckets(midABucket, 1.24, 0.42),
    midB: flushBuckets(midBBucket, 1.38, 0.38),
    nearA: flushBuckets(nearABucket, 1.56, 0.54),
    nearB: flushBuckets(nearBBucket, 1.74, 0.48),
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
      ivoryProb: 0.42,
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
      ivoryProb: 0.5,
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
      ivoryProb: 0.38,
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
      ivoryProb: 0.34,
    },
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
          "--m-peak": `${peak}`,
        } as CSSProperties,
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
export default function Night() {
  const cloudCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = cloudCanvasRef.current;
    if (!canvas) return;
    const work = paintStaticStarCloud(canvas);
    let previous = -Infinity;
    let frame = 0;
    function bake(time: number) {
      if (document.hidden) return;
      if (time - previous < 1000 / 30) {
        frame = requestAnimationFrame(bake);
        return;
      }
      previous = time;
      const end = performance.now() + 4;
      do {
        if (work.next().done) {
          document.removeEventListener("visibilitychange", resume);
          return;
        }
      } while (performance.now() < end);
      frame = requestAnimationFrame(bake);
    }
    function resume() {
      cancelAnimationFrame(frame);
      if (!document.hidden) frame = requestAnimationFrame(bake);
    }
    document.addEventListener("visibilitychange", resume);
    resume();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", resume);
      work.return(undefined);
    };
  }, []);

  return (
    <div className="obs-cosmos-stage" aria-hidden="true">
      <style>{styles}</style>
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
}
