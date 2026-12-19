import {Astrolabe} from "./Astrolabe";
import { memo, useEffect, useMemo, useState } from "react";
import type { HomeQueryValue, OverviewValue, SortKey } from "../dstatus-theme";
import { useLite, getSdk, MetricBar, RegionIcon, useConfig, useResource, useStore } from "../sdk";
import {
  ExpiryPanel,
  type ExpiryNoticeItem,
  type ExpiryNoticeSummary
} from "./ExpiryPanel";
import { ThroughputRibbon } from "./ThroughputRibbon";

interface SpeedSample {
  t: number;
  inBps: number;
  outBps: number;
}

const TREND_WINDOW_SEC = 60;
const TREND_GAP_MS = 10_000;

function useMediaMatch(query: string, initial: boolean): boolean {
  const [matched, setMatched] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(query).matches : initial
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    setMatched(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setMatched(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matched;
}

/** 指标带第四列：THROUGHPUT（分格香槟金能量丝带 + 高亮流光扫过 + 右上 ↓金 / ↑蓝 双速率） */
const ThroughputStripCell = memo(function ThroughputStripCell({
  speed,
  lite,live
}: {
  speed: OverviewValue["speed"];
  lite:boolean;
  live: boolean;
}) {
  const fm = getSdk().format;
  const [{ samples: recorded }, setTrend] = useState<{ samples: SpeedSample[] }>(() =>
    speed.in !== null && speed.out !== null
      ? { samples: [{ t: Date.now(), inBps: speed.in, outBps: speed.out }] }
      : { samples: [] }
  );

  useEffect(() => {
    if (speed.in === null || speed.out === null) return;
    const now = Date.now();
    const inVal = speed.in;
    const outVal = speed.out;
    setTrend((prev) => {
      const last = prev.samples[prev.samples.length - 1];
      if (last && now - last.t > TREND_GAP_MS) {
        return { samples: [{ t: now, inBps: inVal, outBps: outVal }] };
      }
      if (last && now - last.t < 750) return prev;
      const cutoff = now - TREND_WINDOW_SEC * 1000;
      const kept = prev.samples.filter((s) => s.t >= cutoff);
      return { samples: [...kept, { t: now, inBps: inVal, outBps: outVal }] };
    });
  }, [speed.in, speed.out]);

  const ribbonSeries = useMemo(() => {
    if (recorded.length === 0) return [];
    const mapped = recorded.map((s) => ({ ts: s.t, downBps: s.inBps, upBps: s.outBps }));
    return mapped.length === 1 ? [mapped[0], mapped[0]] : mapped;
  }, [recorded]);


  const downText = fm.speed(speed.in).text;
  const upText = fm.speed(speed.out).text;

  return (
    <div className="obs-m-col obs-m-col--wide min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="obs-m-k">THROUGHPUT</span>
        <div className="obs-speed-pair">
          <span className="obs-speed-val obs-speed-val--down whitespace-nowrap">
            <span aria-hidden="true">↓</span>
            <span>{downText}</span>
          </span>
          <span className="obs-speed-val obs-speed-val--up whitespace-nowrap">
            <span aria-hidden="true">↑</span>
            <span>{upText}</span>
          </span>
        </div>
      </div>

      <div className="obs-ribbon-stage mt-3 w-full min-w-0">
        {lite ? <div className="lite-rule"/> : live && ribbonSeries.length >= 2 ? (
          <ThroughputRibbon series={ribbonSeries} height={42} />
        ) : (
          <div className="flex h-[42px] items-end pb-1">
            <MetricBar percent={live ? 36 : 12} severity="ok" heightClass="h-[3.5px]" accent="gold" />
          </div>
        )}
        {!lite && live && <span className="obs-ribbon-sweep" aria-hidden="true" />}
      </div>
    </div>
  );
});

/**
 * Adam 观测台指挥中枢：
 * - 第一眼聚焦在线态势胶囊 + 发光超细大数字 N/M NODES ONLINE + 区域星群快筛 + 右侧克制赛博心跳舞台；
 * - 疏朗四列建筑级 KPI 遥测带：标签 → 关键数字 → 3px 细腻微光渐隐条 → 说明文字，层级清晰不挤行。
 */
export function HomeDashboard({
  ov,
  networkLoading,
  query,
  hasActiveFilters,
  hoveredRegion,
  onHoverRegion,
  onToggleRegion,
  onApplySort
}: {
  ov: OverviewValue;
  networkLoading: boolean;
  query: HomeQueryValue;
  hasActiveFilters: boolean;
  hoveredRegion: string | null;
  onHoverRegion: (code: string | null) => void;
  onToggleRegion: (code: string) => void;
  onApplySort: (by: SortKey, explicitDir?: "asc" | "desc") => void;
}) {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const conn = useStore(ds.connection);
  const allNodesRes = useResource(ds.nodes);

  const {lite}=useLite();
  const isTabletUp = useMediaMatch("(min-width: 640px)", true);
  const showNodes = cfg.home.nodesEnabled;
  const showInstrument = Boolean(showNodes && isTabletUp);
  const regionsVisible = ov.regions.length > 0;

  // 真实 SDK 全站节点到期汇总（不受当前筛选条件影响；正确处理永久/未设到期节点）
  const expirySummary = useMemo<ExpiryNoticeSummary>(() => {
    if (!cfg.home.fields.expireTime) {
      return { mode: "hidden", urgentCount: 0, expiredCount: 0, permanentCount: 0, items: [] };
    }
    const list = allNodesRes.data?.list ?? [];
    if (list.length === 0) {
      return { mode: "none", urgentCount: 0, expiredCount: 0, permanentCount: 0, items: [] };
    }
    let permanentCount = 0;
    const timed: ExpiryNoticeItem[] = [];
    for (const node of list) {
      const ex = node.expiry;
      if (!ex || ex.state === "unset") continue;
      if (ex.state === "permanent") {
        permanentCount += 1;
        continue;
      }
      const days =
        typeof ex.daysLeft === "number" && Number.isFinite(ex.daysLeft)
          ? ex.daysLeft
          : ex.state === "today"
            ? 0
            : ex.state === "expired"
              ? -1
              : null;
      if (days === null) continue;
      timed.push({
        sid: node.sid,
        name: node.name,
        region: node.region,
        expiry: ex,
        daysLeft: days
      });
    }
    if (timed.length === 0) {
      return {
        mode: permanentCount > 0 ? "permanent" : "none",
        urgentCount: 0,
        expiredCount: 0,
        permanentCount,
        items: []
      };
    }
    timed.sort((a, b) => {
      if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
      const atA = a.expiry.at ?? Number.POSITIVE_INFINITY;
      const atB = b.expiry.at ?? Number.POSITIVE_INFINITY;
      if (atA !== atB) return atA - atB;
      return a.name.localeCompare(b.name);
    });
    const urgent = timed.filter(
      (item) =>
        item.expiry.state === "expired" ||
        item.expiry.state === "today" ||
        item.daysLeft < 30
    );
    const expiredCount = urgent.filter(
      (item) => item.expiry.state === "expired" || item.daysLeft < 0
    ).length;
    if (urgent.length > 0) {
      return {
        mode: "urgent",
        urgentCount: urgent.length,
        expiredCount,
        permanentCount,
        items: urgent.slice(0, 3)
      };
    }
    return {
      mode: "upcoming",
      urgentCount: 0,
      expiredCount: 0,
      permanentCount,
      items: timed.slice(0, 3)
    };
  }, [allNodesRes.data?.list, cfg.home.fields.expireTime]);

  if (!showNodes && !regionsVisible) return null;

  const selectedRegions = query.regions ?? [];
  const isLive =
    ov.online > 0 &&
    conn.state !== "offline" &&
    conn.state !== "reconnecting" &&
    !conn.paused;

  const onlinePct = ov.total > 0 ? Math.round((ov.online / ov.total) * 100) : 0;
  const avgLatency = ov.network?.latencyMs ?? null;
  const cpuAvg = ov.resources?.cpuAvg ?? null;
  const memAvg = ov.resources?.memoryAvg ?? null;

  const cpuSeverity =
    cpuAvg === null ? "unknown" : cpuAvg >= 85 ? "critical" : cpuAvg >= 65 ? "warn" : "ok";
  const memSeverity =
    memAvg === null ? "unknown" : memAvg >= 88 ? "critical" : memAvg >= 70 ? "warn" : "ok";

  const cpuHint =
    cpuAvg === null
      ? "等待采样"
      : cpuAvg >= 80
        ? "负载偏高"
        : cpuAvg >= 50
          ? "运行适中"
          : "算力充裕";

  const memHint =
    memAvg === null
      ? "等待采样"
      : memAvg >= 85
        ? "内存吃紧"
        : memAvg >= 60
          ? "占用适中"
          : "运行平稳";

  const periodUsed = ov.periodUsedAll?.used ?? ov.periodTraffic?.used ?? null;
  const todayUsed = ov.todayTraffic?.used ?? null;
  const periodLimit = ov.periodTraffic?.limit ?? null;
  const trafficGaugePct =
    periodLimit && periodLimit > 0 && periodUsed !== null
      ? Math.min(100, (periodUsed / periodLimit) * 100)
      : todayUsed !== null && periodUsed !== null && periodUsed > 0
        ? Math.max(10, Math.min(100, (todayUsed / periodUsed) * 100))
        : todayUsed && todayUsed > 0
          ? 20
          : 0;
  const trafficSeverity =
    periodLimit && periodLimit > 0 && periodUsed !== null
      ? periodUsed / periodLimit >= 0.9
        ? "critical"
        : periodUsed / periodLimit >= 0.75
          ? "warn"
          : "ok"
      : "ok";

  const siteTag = (cfg.site.name || "OBSERVATORY").toUpperCase();
  const statusTone =
    ov.total === 0 ? "is-idle" : ov.offline > 0 ? "is-warn" : "is-ok";

  return (
    <section
      aria-label="集群实时概况"
      className="obs-hero relative z-10 pt-2 pb-1"
    >
      <div className="mx-auto w-full space-y-6">
        {/* 在线概况、区域星盘与到期提醒 */}
        <div className={`obs-hero-top ${showInstrument ? "has-stage" : ""}`}>
          <div className="obs-hero-left relative z-20 flex min-w-0 flex-col gap-3.5">
            {/* 眉线：EDEN OBSERVATORY + 发光态势胶囊 + SITE */}
            <div className="obs-eyebrow-bar">
              <span className="obs-eyebrow-num shrink-0">EDEN</span>
              <span className="shrink-0">OBSERVATORY</span>
              {showNodes && (
                <span className={`obs-status-badge ${statusTone}`}>
                  <span className="obs-status-badge-dot" aria-hidden="true" />
                  <span>
                    {ov.total === 0
                      ? "暂无节点"
                      : ov.offline > 0
                        ? `${ov.offline} 台离线`
                        : "全网正常"}
                  </span>
                </span>
              )}
              <span className="obs-eyebrow-rule" aria-hidden="true" />
              <span className="hidden sm:inline shrink-0 whitespace-nowrap text-zinc-500 dark:text-zinc-500">
                {siteTag}
              </span>
            </div>

            {/* 视觉锚点：发光超细大数字 N / M NODES ONLINE */}
            {showNodes && (
              <div className="relative space-y-2.5">
                <span className="obs-hero-glow" aria-hidden="true" />
                <button
                  type="button"
                  aria-pressed={query.status === "online"}
                  onClick={() =>
                    ds.homeQuery.set({ status: query.status === "online" ? "all" : "online" })
                  }
                  title="点击切换仅看在线节点"
                  className="group relative flex flex-wrap items-baseline gap-x-3 gap-y-1 text-left cursor-pointer"
                >
                  <span className="obs-hero-figure">
                    {ov.online}
                    <span className="mx-1.5 font-extralight text-[0.52em] text-zinc-400 dark:text-zinc-500">
                      /
                    </span>
                    <span className="font-extralight text-[0.55em] text-zinc-500 dark:text-zinc-400">
                      {ov.total}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] font-semibold tracking-[0.2em] uppercase text-[var(--obs-gold)] whitespace-nowrap">
                    NODES ONLINE
                  </span>
                </button>

                {/* 副行：高对比关键态势摘要 + 异常直达入口 */}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  <span className="whitespace-nowrap font-medium text-zinc-700 dark:text-zinc-300">
                    {onlinePct}% 节点在线
                  </span>
                  {avgLatency === null && !isTabletUp && networkLoading && (
                    <span aria-hidden="true" style={{ width: "calc(4em + 6ch + 1.5rem)", height: "1em", visibility: "hidden" }} />
                  )}
                  {avgLatency !== null && (
                    <>
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <span className="whitespace-nowrap">
                        全网均延{" "}
                        <strong className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                          {fm.latency(avgLatency).text}
                        </strong>
                      </span>
                    </>
                  )}
                  {ov.regions.length > 0 && (
                    <>
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <span className="whitespace-nowrap">{ov.regions.length} 个区域数据互联</span>
                    </>
                  )}
                  {ov.offline > 0 && (
                    <>
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <button
                        type="button"
                        onClick={() =>
                          ds.homeQuery.set({
                            status: query.status === "offline" ? "all" : "offline"
                          })
                        }
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/18 transition-colors cursor-pointer"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                        定位 {ov.offline} 台离线
                      </button>
                    </>
                  )}
                  {hasActiveFilters && (
                    <>
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <button
                        type="button"
                        onClick={() => ds.homeQuery.reset()}
                        className="whitespace-nowrap text-[var(--obs-gold)] hover:underline cursor-pointer"
                      >
                        清除筛选
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* CONSTELLATIONS 地区星群药丸 */}
            {regionsVisible && (
              <div className="atlas-regions mt-1 flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-zinc-500 dark:text-zinc-500 mr-0.5 shrink-0">
                  CONSTELLATIONS
                </span>
                {ov.regions.map((r) => {
                  const code = r.code;
                  if (!code) return null;
                  const active = selectedRegions.includes(code);
                  const hovered = hoveredRegion === code;
                  const label = fm.region(r, "short").text || r.name || code;
                  const hasRegionOffline = r.online < r.total;
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onToggleRegion(code)}
                      onMouseEnter={() => onHoverRegion(code)}
                      onMouseLeave={() => onHoverRegion(null)}
                      className={`obs-constellation-pill inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] leading-tight transition-colors cursor-pointer shrink-0 ${
                        active
                          ? "obs-pill--active font-medium"
                          : hovered
                            ? "border-[var(--obs-gold-border)] text-zinc-900 dark:text-zinc-100"
                            : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-700 dark:text-zinc-300 hover:border-[var(--obs-gold-border)]"
                      }`}
                    >
                      <RegionIcon region={r} size="sm" />
                      <span className="whitespace-nowrap">{label}</span>
                      <span
                        className={`font-mono text-[10.5px] tabular-nums ${
                          hasRegionOffline
                            ? "text-amber-600 dark:text-[var(--obs-gold)] font-medium"
                            : "text-zinc-400 dark:text-zinc-500"
                        }`}
                      >
                        {r.online}/{r.total}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {showInstrument && <Astrolabe regions={cfg.home.regionMap.enabled && cfg.home.regionMap.showMap ? ov.regions : []} selected={selectedRegions}
            hovered={hoveredRegion} select={onToggleRegion} hover={onHoverRegion}/>}
          {showInstrument && (
            <div className="relative z-10 min-w-0 w-full">
              <ExpiryPanel
                total={ov.total}
                live={isLive}
                expirySummary={expirySummary}
                onShowUrgentFilter={
                  expirySummary.mode === "urgent"
                    ? () =>
                        ds.homeQuery.set({
                          expiry:
                            expirySummary.expiredCount > 0 &&
                            expirySummary.expiredCount === expirySummary.urgentCount
                              ? query.expiry === "expired"
                                ? "all"
                                : "expired"
                              : query.expiry === "within30d"
                                ? "all"
                                : "within30d"
                        })
                    : undefined
                }
              />
            </div>
          )}
        </div>

        {/* 建筑级四列 KPI 遥测带：标签 → 单行不折行关键数字 → 3.5px 长方形微光段条 → 说明文字 */}
        {showNodes && (
          <div className="obs-metrics-strip relative z-20">
            {/* Col 1: CPU AVG */}
            <button
              type="button"
              onClick={() => onApplySort("cpu", "desc")}
              title="按 CPU 使用率降序排列"
              className="obs-m-col text-left cursor-pointer group"
            >
              <span className="obs-m-k group-hover:text-[var(--obs-gold)] transition-colors">
                CPU AVG
              </span>
              <div className="obs-m-val mt-2 font-mono leading-none font-light tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums">
                {cpuAvg !== null ? `${cpuAvg.toFixed(1)}%` : "--"}
              </div>
              <div className="mt-3">
                <MetricBar
                  percent={cpuAvg}
                  severity={cpuSeverity}
                  heightClass="h-[3.5px]"
                  accent="gold"
                />
              </div>
              <div className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-500">
                {cpuHint}
              </div>
            </button>

            {/* Col 2: MEMORY AVG */}
            <button
              type="button"
              onClick={() => onApplySort("memory", "desc")}
              title="按内存使用率降序排列"
              className="obs-m-col text-left cursor-pointer group"
            >
              <span className="obs-m-k group-hover:text-[var(--obs-gold)] transition-colors">
                MEMORY AVG
              </span>
              <div className="obs-m-val mt-2 font-mono leading-none font-light tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums">
                {memAvg !== null ? `${memAvg.toFixed(1)}%` : "--"}
              </div>
              <div className="mt-3">
                <MetricBar
                  percent={memAvg}
                  severity={memSeverity}
                  heightClass="h-[3.5px]"
                  accent="blue"
                />
              </div>
              <div className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-500">
                {memHint}
              </div>
            </button>

            {/* Col 3: TODAY TRAFFIC */}
            <button
              type="button"
              onClick={() => onApplySort("remainingTraffic", "asc")}
              title="按剩余流量排序"
              className="obs-m-col text-left cursor-pointer group"
            >
              <span className="obs-m-k group-hover:text-[var(--obs-gold)] transition-colors">
                TODAY TRAFFIC
              </span>
              <div className="obs-m-val mt-2 font-mono leading-none font-light tracking-tight text-zinc-950 dark:text-zinc-50 tabular-nums">
                {todayUsed !== null ? fm.bytes(todayUsed).text : "--"}
              </div>
              <div className="mt-3">
                <MetricBar
                  percent={trafficGaugePct}
                  severity={trafficSeverity}
                  heightClass="h-[3.5px]"
                  accent="gold"
                />
              </div>
              <div className="mt-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-500 tabular-nums truncate">
                {periodUsed !== null ? `周期 ${fm.bytes(periodUsed).text}` : "本周期统计"}
              </div>
            </button>

            {/* Col 4: THROUGHPUT (矩形微砖极光丝带 + 柔光扫过 + ↓金 ↑蓝 双速率) */}
            {isTabletUp && <ThroughputStripCell
              speed={ov.speed}
              live={isLive} lite={lite}
            />}

            <div className="obs-sheen-clip" aria-hidden="true">
              <span className="obs-sheen-line obs-sheen-line--slow" />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
