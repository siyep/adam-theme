import { memo, useEffect, useMemo, useState } from "react";
import type { ExpiryView, RegionView } from "../dstatus-theme";
import { getSdk, RegionIcon } from "../sdk";

export interface ExpiryNoticeItem {
  sid: string;
  name: string;
  region: RegionView;
  expiry: ExpiryView;
  daysLeft: number;
}

export interface ExpiryNoticeSummary {
  mode: "urgent" | "upcoming" | "permanent" | "none" | "hidden";
  urgentCount: number;
  expiredCount: number;
  permanentCount: number;
  items: ExpiryNoticeItem[];
}

export interface CyberPulseStageProps {
  offline: number;
  total: number;
  inBps: number;
  outBps: number;
  latencyMs: number | null;
  live: boolean;
  expirySummary: ExpiryNoticeSummary;
  onShowUrgentFilter?: () => void;
}

interface PulseSample {
  amp: number;
  skew: number;
  jitter: number;
  seq: number;
}

const BEAT_COUNT = 5;
const SEED_WEIGHTS = [0.46, 0.84, 1.0, 0.64, 0.38] as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function makeSample(inBps: number, outBps: number, latencyMs: number | null, seq: number): PulseSample {
  const totalBps = Math.max(0, (inBps || 0) + (outBps || 0));
  // 对数压缩吞吐量，低流量（几十 Kbps）到高流量（数百 Mbps）均有自然可见的振幅变化
  const logMag = Math.log10(1 + totalBps / 1024);
  const baseAmp = clamp(0.32 + logMag * 0.145, 0.30, 1.0);
  const skew = totalBps > 0 ? clamp(((inBps || 0) - (outBps || 0)) / totalBps, -1, 1) : 0;
  const jitter = latencyMs !== null && Number.isFinite(latencyMs) ? clamp(latencyMs / 280, 0.08, 1) : 0.25;
  return { amp: baseAmp, skew, jitter, seq };
}

function buildSeedSamples(inBps: number, outBps: number, latencyMs: number | null): PulseSample[] {
  const cur = makeSample(inBps, outBps, latencyMs, 0);
  return SEED_WEIGHTS.map((w, idx) => ({
    amp: clamp(cur.amp * (0.62 + w * 0.44), 0.24, 1.0),
    skew: clamp(cur.skew * (idx % 2 === 0 ? 1 : -0.7) + (idx - 2) * 0.14, -1, 1),
    jitter: clamp(cur.jitter * (0.72 + ((idx * 3) % 5) * 0.12), 0.08, 1),
    seq: idx
  }));
}

function fmt(n: number): string {
  return n.toFixed(1);
}

/**
 * 基于真实吞吐/延迟采样序列生成 5 组形态、振幅、相位各不相同的动态心电波形，
 * 彻底告别三条一模一样的静态尖峰；仅在 SDK 真实遥测帧到达时更新路径，零 RAF 轮询开销。
 */
function buildDynamicWaveforms(samples: PulseSample[], idle: boolean) {
  const width = 360;
  const baseY = 42;
  const centers = [38, 108, 180, 252, 318];
  const ampScale = idle ? 0.38 : 1.0;

  let ecg = `M0 ${baseY}`;
  const harmonicPts: Array<[number, number]> = [[0, baseY + 6]];
  const echoPts: Array<[number, number]> = [[0, baseY - 3]];

  for (let i = 0; i < BEAT_COUNT; i++) {
    const s = samples[i] ?? samples[samples.length - 1];
    // 互异的天然形态因子，保证同一帧内 5 个波峰高低宽窄绝不雷同
    const phaseShift = Math.sin((s.seq + 1) * 1.37 + i * 1.91) * 4.5;
    const cx = centers[i] + phaseShift + s.skew * 3.2;
    const morph = 0.56 + 0.44 * Math.abs(Math.sin((s.seq + 2) * 0.83 + i * 1.47));
    const peakH = clamp((11 + s.amp * 21) * morph * ampScale, 6, 33);
    const troughD = clamp((5 + s.jitter * 14 + s.amp * 6) * (0.72 + (i % 3) * 0.16) * ampScale, 3.5, 22);
    const pBump = clamp((2.5 + s.amp * 4.2) * (0.7 + ((i + s.seq) % 3) * 0.18) * ampScale, 1.8, 7.5);
    const tWave = clamp((3.2 + (1 - s.jitter * 0.4) * 5.6) * ampScale, 2.0, 9.5);
    const halfW = clamp(18 + s.jitter * 6 + (i === 2 ? 3 : 0), 16, 26);

    const x0 = Math.max(4, cx - halfW);
    const xP = cx - halfW * 0.62;
    const xQ = cx - halfW * 0.28;
    const xR = cx;
    const xS = cx + halfW * 0.26;
    const xT = cx + halfW * 0.66;
    const xEnd = Math.min(width - 4, cx + halfW);

    const yP = baseY - pBump;
    const yQ = baseY + Math.min(8, troughD * 0.44);
    const yR = baseY - peakH;
    const yS = baseY + troughD;
    const yT = baseY - tWave;

    ecg += ` L${fmt(x0)} ${baseY}`;
    ecg += ` L${fmt(xP)} ${fmt(yP)}`;
    ecg += ` L${fmt(xQ)} ${fmt(yQ)}`;
    ecg += ` L${fmt(xR)} ${fmt(yR)}`;
    ecg += ` L${fmt(xS)} ${fmt(yS)}`;
    ecg += ` L${fmt(xT)} ${fmt(yT)}`;
    ecg += ` L${fmt(xEnd)} ${baseY}`;

    // 第二轨薄荷绿谐波：错开相位，反映下行/上行与延迟起伏
    const harmSign = i % 2 === 0 ? -1 : 1;
    const harmY = clamp(baseY + 4 + harmSign * (5 + s.amp * 9 + s.jitter * 5) * ampScale, 16, 62);
    harmonicPts.push([cx - 6, harmY]);

    // 第三轨微弱延迟回波：进一步丰富多层次动态感
    const echoSign = (i + s.seq) % 2 === 0 ? 1 : -1;
    const echoY = clamp(baseY - 2 + echoSign * (4 + s.jitter * 8) * ampScale, 18, 58);
    echoPts.push([cx + 8, echoY]);
  }

  ecg += ` L${width} ${baseY}`;
  const area = `${ecg} L${width} 72 L0 72 Z`;

  harmonicPts.push([width, baseY + 5]);
  echoPts.push([width, baseY - 2]);

  const toSmoothSpline = (pts: Array<[number, number]>) => {
    let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const mx = (x1 + x2) / 2;
      d += ` C${fmt(mx)} ${fmt(y1)}, ${fmt(mx)} ${fmt(y2)}, ${fmt(x2)} ${fmt(y2)}`;
    }
    return d;
  };

  return {
    ecg,
    area,
    harmonic: toSmoothSpline(harmonicPts),
    echo: toSmoothSpline(echoPts)
  };
}

/**
 * 动态赛博心跳 + 真实 SDK 节点到期提醒模块：
 * - 上方：全宽动态变化心电图（5 组异态波峰随真实吞吐/延迟动态演化 + 错相薄荷谐波 + 回波轨迹，纯 SVG + GPU CSS 合成）；
 * - 下方：节点到期提醒（不足 30 天高亮提醒续费；均充足时展示剩余天数最少的 3 台；永久/无到期优雅兜底）。
 */
export const CyberPulseStage = memo(function CyberPulseStage({
  offline,
  total,
  inBps,
  outBps,
  latencyMs,
  live,
  expirySummary,
  onShowUrgentFilter
}: CyberPulseStageProps) {
  const ds = getSdk();
  const fm = ds.format;
  const totalBps = Math.max(0, (inBps || 0) + (outBps || 0));
  const degraded = offline > 0;
  const idle = total === 0 || !live;

  const [samples, setSamples] = useState<PulseSample[]>(() =>
    buildSeedSamples(inBps, outBps, latencyMs)
  );

  useEffect(() => {
    if (!live && total === 0) return;
    setSamples((prev) => {
      const nextSeq = (prev[prev.length - 1]?.seq ?? 0) + 1;
      const next = makeSample(inBps, outBps, latencyMs, nextSeq);
      const sliced = prev.length >= BEAT_COUNT ? prev.slice(1) : prev;
      return [...sliced, next];
    });
  }, [inBps, outBps, latencyMs, live, total]);

  const waves = useMemo(() => buildDynamicWaveforms(samples, idle), [samples, idle]);

  const activityTier =
    totalBps >= 50 * 1024 * 1024
      ? "fast"
      : totalBps >= 1024 * 1024
        ? "medium"
        : "calm";

  const isUrgent = expirySummary.mode === "urgent";
  const hasExpired = expirySummary.expiredCount > 0;

  return (
    <div
      className={`obs-pulse-stage ${degraded ? "is-degraded" : ""} ${idle ? "is-idle" : ""} ${isUrgent ? "has-urgent" : ""}`}
      data-tier={activityTier}
      aria-label="动态集群心跳与节点到期提醒"
    >
      {/* 上方：全宽动态变化多态心电图（随真实吞吐与延迟动态变化，零 RAF / 零 Canvas 常驻重绘） */}
      <div className="obs-pulse-scope" aria-hidden="true">
        <svg
          className="obs-pulse-svg"
          viewBox="0 0 360 72"
          preserveAspectRatio="none"
          focusable="false"
        >
          <defs>
            <linearGradient id="obs-ecg-gold" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--obs-gold)" stopOpacity="0.16" />
              <stop offset="34%" stopColor="var(--obs-gold)" stopOpacity="0.90" />
              <stop offset="70%" stopColor="var(--obs-gold-bright)" stopOpacity="1" />
              <stop offset="100%" stopColor="var(--obs-mint)" stopOpacity="0.24" />
            </linearGradient>
            <linearGradient id="obs-ecg-mint" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--obs-mint)" stopOpacity="0.06" />
              <stop offset="48%" stopColor="var(--obs-mint)" stopOpacity="0.72" />
              <stop offset="84%" stopColor="var(--obs-gold)" stopOpacity="0.46" />
              <stop offset="100%" stopColor="var(--obs-mint)" stopOpacity="0.08" />
            </linearGradient>
            <linearGradient id="obs-ecg-echo" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--obs-blue)" stopOpacity="0.04" />
              <stop offset="52%" stopColor="var(--obs-blue)" stopOpacity="0.48" />
              <stop offset="100%" stopColor="var(--obs-gold)" stopOpacity="0.06" />
            </linearGradient>
            <linearGradient id="obs-ecg-area" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="var(--obs-gold)" stopOpacity="0.18" />
              <stop offset="74%" stopColor="var(--obs-mint)" stopOpacity="0.03" />
              <stop offset="100%" stopColor="var(--obs-gold)" stopOpacity="0" />
            </linearGradient>
          </defs>

          <line x1="0" y1="42" x2="360" y2="42" className="obs-scope-grid is-mid" />

          <path d={waves.area} fill="url(#obs-ecg-area)" />

          <path
            d={waves.echo}
            fill="none"
            stroke="url(#obs-ecg-echo)"
            strokeWidth="0.95"
            className="obs-wave-echo"
          />

          <path
            d={waves.harmonic}
            fill="none"
            stroke="url(#obs-ecg-mint)"
            strokeWidth="1.15"
            className="obs-wave-harmonic"
          />

          <path
            d={waves.ecg}
            fill="none"
            stroke="var(--obs-gold)"
            strokeOpacity="0.22"
            strokeWidth="1.05"
          />

          <path
            d={waves.ecg}
            fill="none"
            stroke="url(#obs-ecg-gold)"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="obs-wave-beam"
          />
        </svg>

        <span className="obs-scope-scan" />
      </div>

      {/* 下方：节点到期时间提醒（不足 30 天醒目克制提醒；全充足则展示剩余最少的 3 台） */}
      <div className="obs-expiry-panel">
        <div className="obs-expiry-head">
          <span className="obs-expiry-title">
            <span
              className={`obs-pulse-dot ${
                hasExpired ? "is-critical" : isUrgent ? "is-warn" : idle ? "is-idle" : ""
              }`}
            />
            <span>{isUrgent ? "续费提醒" : "最近到期"}</span>
          </span>

          {isUrgent ? (
            onShowUrgentFilter ? (
              <button
                type="button"
                onClick={onShowUrgentFilter}
                className={`obs-expiry-badge ${hasExpired ? "is-critical" : "is-warn"} cursor-pointer`}
                title="点击筛选 30 天内需续费节点"
              >
                {expirySummary.urgentCount} 台不足 30 天
              </button>
            ) : (
              <span className={`obs-expiry-badge ${hasExpired ? "is-critical" : "is-warn"}`}>
                {expirySummary.urgentCount} 台不足 30 天
              </span>
            )
          ) : expirySummary.mode === "upcoming" ? (
            <span className="obs-expiry-badge is-ok">余期充足 · 最近 3 台</span>
          ) : expirySummary.mode === "permanent" ? (
            <span className="obs-expiry-badge is-ok">永久有效</span>
          ) : (
            <span className="obs-expiry-badge is-muted">到期监测</span>
          )}
        </div>

        {expirySummary.items.length > 0 ? (
          <ul className="obs-expiry-list" aria-label={isUrgent ? "即将到期节点" : "剩余时间最少节点"}>
            {expirySummary.items.map((item) => {
              const remText = fm.expiry(item.expiry, "remaining").text;
              const labelText =
                item.expiry.state === "active" ? `剩 ${remText}` : remText;
              const toneCls =
                item.expiry.state === "expired" || item.expiry.state === "today" || item.daysLeft <= 7
                  ? "is-critical"
                  : item.daysLeft < 30
                    ? "is-warn"
                    : "is-ok";
              const dateHint = item.expiry.at
                ? `${item.name} · ${fm.expiry(item.expiry, "date").fullText}`
                : item.name;
              return (
                <li key={item.sid}>
                  <a
                    href={ds.router.href("node", { sid: item.sid })}
                    className="obs-expiry-row"
                    title={dateHint}
                  >
                    <span className="obs-expiry-node">
                      <RegionIcon region={item.region} size="sm" />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className={`obs-expiry-days font-mono tabular-nums ${toneCls}`}>
                      {labelText}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="obs-expiry-empty">
            {expirySummary.mode === "permanent"
              ? `全站 ${expirySummary.permanentCount} 台永久节点 · 无需续费`
              : expirySummary.mode === "hidden"
                ? "站点未公开节点到期字段"
                : total === 0
                  ? "等待节点接入"
                  : "所有节点均未设置到期时间"}
          </div>
        )}
      </div>
    </div>
  );
});
