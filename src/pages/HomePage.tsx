import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type {
  ExpiryFilter,
  IspRouteTier,
  NetworkView,
  NodeView,
  SortKey
} from "../dstatus-theme";
import {
  getSdk,
  MetricBar,
  NumCell,
  OsIcon,
  PurchaseBar,
  RegionIcon,
  ResourceBanner,
  severityTone,
  TagPill,
  useConfig,
  useResource,
  useStore,
  useThemeSettings
} from "../sdk";
import { HomeDashboard } from "../components/HomeDashboard";
import { IspTrendBars } from "../components/IspTrendBars";
import { RateSlot } from "../components/RateSlot";
import { LatencySparkline } from "../components/LatencySparkline";

const EXPIRY_OPTIONS: Array<{ id: ExpiryFilter; label: string }> = [
  { id: "all", label: "全部到期" },
  { id: "expired", label: "已过期" },
  { id: "within3d", label: "3 天内" },
  { id: "within7d", label: "7 天内" },
  { id: "within30d", label: "30 天内" }
];

const HEALTH_FILTERS: Array<{ id: NodeView["health"]["level"]; label: string }> = [
  { id: "ok", label: "正常" },
  { id: "warn", label: "警告" },
  { id: "critical", label: "严重" },
  { id: "offline", label: "离线" }
];

function routeTierClass(tier: IspRouteTier): string {
  switch (tier) {
    case "premium":
      return "text-emerald-600 dark:text-emerald-400";
    case "optimized":
      return "text-zinc-600 dark:text-zinc-300";
    case "weak":
      return "text-amber-600 dark:text-amber-400";
    default:
      return "text-zinc-400 dark:text-zinc-500";
  }
}

const NodeCard = memo(function NodeCard({
  node,
  net,
  pinned,
  compact,
  onTogglePin,
  onFilterTag
}: {
  node: NodeView;
  net: NetworkView | undefined;
  pinned: boolean;
  compact: boolean;
  onTogglePin: (sid: string) => void;
  onFilterTag: (name: string) => void;
}) {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const settings = useThemeSettings();
  const homeNetwork = useStore(ds.preferences.homeNetwork);
  const homeMemory = useStore(ds.preferences.homeMemory);
  const [expanded,setExpanded]=useState(false);
  const [tagsExpanded, setTagsExpanded] = useState(false);

  const tone = severityTone(node.health.level);
  const canDetail = node.detailAvailability === "ok" && cfg.pages.includes("node");
  const href = canDetail ? ds.router.href("node", { sid: node.sid }) : undefined;
  const showRoutes = cfg.home.ispRouteEnabled !== false && settings.showIspRoutes;
  const showFields = cfg.home.fields;

  const fullestPct = node.fullestDisk?.percent ?? node.disk?.usage ?? null;
  const hasDistinctFullestDisk = Boolean(
    node.fullestDisk &&
      node.fullestDisk.total != null &&
      node.disk &&
      node.fullestDisk.total !== node.disk.total
  );
  const fullestSeverity =
    fullestPct === null
      ? "unknown"
      : fullestPct >= 90
        ? "critical"
        : fullestPct >= 80
          ? "warn"
          : "ok";

  const cycleMemoryPref = () => {
    if (homeMemory.detail === "memory" && homeMemory.value === "percent") {
      ds.preferences.homeMemory.set({ value: "used", detail: "memory" });
    } else if (homeMemory.detail === "memory" && homeMemory.value === "used") {
      ds.preferences.homeMemory.set({ value: "percent", detail: "swap" });
    } else {
      ds.preferences.homeMemory.set({ value: "percent", detail: "memory" });
    }
  };

  const memReading =
    homeMemory.detail === "swap" && node.swap ? node.swap : node.memory;
  const memLabel = homeMemory.detail === "swap" && node.swap ? "SWAP" : "MEM";

  const visibleTags = tagsExpanded ? node.tags : node.tags.slice(0, 3);
  const hiddenTagCount = Math.max(0, node.tags.length - visibleTags.length);
  const sparklinePoints = useMemo(
    () => (net ? net.trend24h.map((b) => ({ ms: b.latencyMs, loss: b.lossPct })) : []),
    [net?.trend24h]
  );

  const cardRectRef = useRef<{ left: number; top: number } | null>(null);

  const handleCardEnter = (e: ReactMouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    cardRectRef.current = { left: rect.left, top: rect.top };
  };

  const handleCardLeave = () => {
    cardRectRef.current = null;
  };

  const handleCardMove = (e: ReactMouseEvent<HTMLElement>) => {
    const cached = cardRectRef.current;
    if (!cached) {
      const rect = e.currentTarget.getBoundingClientRect();
      cardRectRef.current = { left: rect.left, top: rect.top };
      e.currentTarget.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(1)}px`);
      e.currentTarget.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(1)}px`);
      return;
    }
    e.currentTarget.style.setProperty("--mx", `${(e.clientX - cached.left).toFixed(1)}px`);
    e.currentTarget.style.setProperty("--my", `${(e.clientY - cached.top).toFixed(1)}px`);
  };

  const healthAttr = !node.online ? "offline" : node.health.level;

  return (
    <article
      onMouseEnter={handleCardEnter}
      onMouseLeave={handleCardLeave}
      onMouseMove={handleCardMove}
      data-expanded={expanded?"yes":"no"}
      data-health={healthAttr}
      className={`ds-surface obs-node-card group relative flex flex-col rounded-[10px] border ${
        pinned ? "is-pinned" : ""
      } ${!node.online ? "is-offline" : ""} ${compact ? "p-4 gap-2.5" : "p-5 gap-3.5"}`}
    >
      {/* 鼠标跟随顶部 1px 琥珀金聚光线 + 柔和径向光斑（纯 CSS 变量，零重渲染） */}
      <div className="obs-card-light" aria-hidden="true" />

      {/* 顶部身份行（克制建筑感 10px 圆角 + 疏朗留白：国旗/节点名、分组/协议药丸、置顶与信号轨球） */}
      <div className="atlas-name relative z-[1] flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <RegionIcon region={node.region} size="md" title={fm.region(node.region, "short").text} />
            {href ? (
              <a
                href={href}
                className="truncate text-[15.5px] font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50 hover:text-[var(--obs-gold)] transition-colors"
              >
                {node.name}
              </a>
            ) : (
              <span className="truncate text-[15.5px] font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                {node.name}
              </span>
            )}
          </div>

          <div
            className="mt-1.5 flex items-center gap-2 overflow-hidden whitespace-nowrap text-[11.5px] text-zinc-500 dark:text-zinc-400"
            title={[
              fm.region(node.region, "short").text,
              node.groups.map((g) => g.name).join(" / "),
              fm.os(node.os).text,
              !node.online ? fm.offline(node.lastOnlineAt).text : ""
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            {(() => {
              const namedGroups = node.groups.filter((g) => g.name && g.name !== "默认分组");
              const primaryLabel =
                namedGroups.length > 0
                  ? namedGroups.map((g) => g.name).join(" / ")
                  : node.tags.length > 0
                    ? node.tags[0].name
                    : node.groups[0]?.name || fm.region(node.region, "short").text;
              return primaryLabel ? (
                <span className="max-w-[9rem] truncate text-zinc-500 dark:text-zinc-400">
                  {primaryLabel}
                </span>
              ) : null;
            })()}
            {node.protocol && (
              <span className="obs-chip-proto shrink-0">
                {fm.protocol(node.protocol).text}
              </span>
            )}
            {!node.online && (
              <span className="shrink-0 font-mono text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                · {fm.offline(node.lastOnlineAt).text}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onTogglePin(node.sid)}
            title={pinned ? "取消本机置顶" : "本机置顶此节点"}
            aria-label={pinned ? "取消置顶" : "置顶"}
            aria-pressed={pinned}
            className={`inline-flex h-6 w-6 items-center justify-center rounded-md text-xs transition-[color,background-color,border-color,opacity] cursor-pointer ${
              pinned
                ? "bg-[var(--obs-gold-soft)] text-[var(--obs-gold)] border border-[var(--obs-gold-border)] opacity-100"
                : "text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-[var(--obs-gold)] opacity-55 sm:opacity-35 sm:group-hover:opacity-100 focus:opacity-100"
            }`}
          >
            ★
          </button>
          {/* 观测台圆形信号轨球（语义微光芯，悬停亮金环并激活轨道星粒） */}
          <span
            className={`obs-signal-orb ${!node.online ? "is-off" : `is-${node.health.level}`}`}
            aria-hidden="true"
          >
            <span className={`obs-signal-core ${tone.dot}`} />
          </span>
        </div>
      </div>

      {/* 资源指标三列：CPU 香槟金 / MEM 冰蓝 / DSK 星云紫（细腻 4px 柔光渐隐条 + 极细刻度） */}
      <div className="atlas-resources relative z-[1] grid grid-cols-3 gap-3.5">
        <div>
          <div className="flex items-baseline justify-between gap-1 text-[12.5px]">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400">CPU</span>
            <NumCell
              value={fm.percent(node.cpu.usage)}
              className={`font-semibold ${
                node.online && (node.cpu.severity === "critical" || node.cpu.severity === "warn")
                  ? severityTone(node.cpu.severity).text
                  : "text-zinc-950 dark:text-zinc-50"
              }`}
            />
          </div>
          <div className="mt-2">
            <MetricBar
              percent={node.cpu.usage}
              severity={node.online ? node.cpu.severity : "offline"}
              heightClass="h-[4px]"
              accent="gold"
            />
          </div>
          {showFields.resourceValues && (
            <div className="mt-1.5 flex items-center justify-between gap-1 font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500">
              <span className="shrink-0">{node.cpu.cores ? `${node.cpu.cores} 核` : "--"}</span>
              {node.diagnostics.temperature && (
                <span className="shrink-0 tabular-nums whitespace-nowrap">
                  {fm.temperature(node.diagnostics.temperature.valueC).text}
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={cycleMemoryPref}
          title={
            memReading
              ? `已用 ${fm.bytes(memReading.used).text} / 共 ${fm.bytes(memReading.total).text}（点击切换 MEM / 用量 / SWAP）`
              : "点击切换 MEM% / 用量 / SWAP"
          }
          className="text-left cursor-pointer group/mem"
        >
          <div className="flex items-baseline justify-between gap-1 text-[12.5px]">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400 group-hover/mem:text-[var(--obs-gold)]">
              {memLabel}
            </span>
            <NumCell
              value={
                homeMemory.value === "used" && memReading
                  ? fm.bytes(memReading.used)
                  : fm.percent(memReading?.usage)
              }
              className={`font-semibold ${
                node.online &&
                memReading &&
                (memReading.severity === "critical" || memReading.severity === "warn")
                  ? severityTone(memReading.severity).text
                  : "text-zinc-950 dark:text-zinc-50"
              }`}
            />
          </div>
          <div className="mt-2">
            <MetricBar
              percent={memReading?.usage ?? null}
              severity={node.online ? (memReading?.severity ?? "unknown") : "offline"}
              heightClass="h-[4px]"
              accent="blue"
            />
          </div>
          {showFields.resourceValues && (
            <div className="mt-1.5 font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 truncate tabular-nums">
              {memReading
                ? fm.bytes(memReading.total).text
                : fm.state("swap", node.swapState).text}
            </div>
          )}
        </button>

        <div>
          <div className="flex items-baseline justify-between gap-1 text-[12.5px]">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400">DSK</span>
            <NumCell
              value={fm.percent(fullestPct)}
              className={`font-semibold ${
                node.online && (fullestSeverity === "critical" || fullestSeverity === "warn")
                  ? severityTone(fullestSeverity).text
                  : "text-zinc-950 dark:text-zinc-50"
              }`}
            />
          </div>
          <div className="mt-2">
            <MetricBar
              percent={fullestPct}
              severity={node.online ? fullestSeverity : "offline"}
              heightClass="h-[4px]"
              accent="purple"
            />
          </div>
          {showFields.resourceValues && (
            <div
              className="mt-1.5 font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 truncate tabular-nums"
              title={
                hasDistinctFullestDisk && node.fullestDisk && node.disk
                  ? `最满盘 ${node.fullestDisk.mount || "未命名"}：${fm.bytes(node.fullestDisk.used).text}/${fm.bytes(node.fullestDisk.total).text}；整机：${fm.bytes(node.disk.used).text}/${fm.bytes(node.disk.total).text}`
                  : node.disk
                    ? `已用 ${fm.bytes(node.disk.used).text} / 共 ${fm.bytes(node.disk.total).text}`
                    : undefined
              }
            >
              {hasDistinctFullestDisk && node.fullestDisk
                ? fm.bytes(node.fullestDisk.total).text
                : node.disk
                  ? fm.bytes(node.disk.total).text
                  : "--"}
            </div>
          )}
        </div>
      </div>

      {/* 底部速率与运行/到期行 + 细腻柔光月度流量条 */}
      <div className="relative z-[1] border-t border-zinc-200/60 dark:border-zinc-800/75 pt-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
            <RateSlot direction="down" bytesPerSec={node.net.outSpeed} unitMode={cfg.home.speedUnit} />
            <RateSlot direction="up" bytesPerSec={node.net.inSpeed} unitMode={cfg.home.speedUnit} />
          </div>
          <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
            {node.online && showFields.uptime && node.uptime !== null && (
              <span className="truncate">运行 {fm.uptime(node.uptime, { style: "home" }).text}</span>
            )}
            {node.online &&
              showFields.uptime &&
              node.uptime !== null &&
              showFields.expireTime &&
              node.expiry.state !== "unset" && (
                <span aria-hidden="true" className="opacity-45">·</span>
              )}
            {showFields.expireTime && node.expiry.state !== "unset" && (
              <span
                className={
                  node.expiry.severity === "critical"
                    ? "text-rose-600 dark:text-rose-400 font-medium"
                    : node.expiry.severity === "warn"
                      ? "text-[var(--obs-gold)] font-medium"
                      : ""
                }
                title={fm.expiry(node.expiry, "date").fullText}
              >
                剩 {fm.expiry(node.expiry, "remaining").text}
              </span>
            )}
          </div>
        </div>

        {node.traffic.readState === "ok" && !node.traffic.unlimited && node.traffic.usage !== null && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums">
              <span className="truncate">
                {fm.trafficPeriod(node.traffic.period, "short").text || "周期"}{" "}
                <span className="text-zinc-600 dark:text-zinc-300">
                  {fm.bytes(node.traffic.used, node.traffic.unitBase).text}
                </span>
                {node.traffic.limit !== null
                  ? ` / ${fm.bytes(node.traffic.limit, node.traffic.unitBase).text}`
                  : ""}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {node.diagnostics.fan && (
                  <span>{fm.rpm(node.diagnostics.fan.rpm).text}</span>
                )}
                <span
                  className={
                    node.traffic.overLimit || node.traffic.severity === "critical"
                      ? "text-rose-500 font-medium"
                      : node.traffic.severity === "warn"
                        ? "text-[var(--obs-gold)] font-medium"
                        : "text-zinc-500 dark:text-zinc-400"
                  }
                >
                  {fm.percent(node.traffic.usage).text}
                </span>
              </span>
            </div>
            <MetricBar
              percent={node.traffic.usage}
              severity={node.traffic.overLimit ? "critical" : node.traffic.severity}
              heightClass="h-[3.5px]"
              accent="gold"
            />
          </div>
        )}
      </div>

      {/* 首页紧凑三网情况区：保留原样不动 */}
      {cfg.home.networkHasTargets && net && (showFields.latency || showFields.packetLoss) && (
        <div className="relative z-[1] border-t border-zinc-100 dark:border-zinc-800/75 pt-1.5">
          {homeNetwork === "isp" && net.isps.length > 0 ? (
            <div className="grid grid-cols-3 divide-x divide-zinc-100 dark:divide-zinc-800/75">
              {net.isps.map((isp) => {
                const notConfigured =
                  isp.targetCount === 0 &&
                  isp.state !== "loading" &&
                  isp.state !== "refresh-failed";
                const isUnresp = !notConfigured && isp.unresponsive === true;
                const latWarn =
                  !notConfigured &&
                  !isUnresp &&
                  (isp.latencySeverity === "warn" || isp.latencySeverity === "critical");
                return (
                  <div key={isp.code} className="px-1.5 first:pl-0 last:pr-0 min-w-0">
                    <div className="flex items-baseline justify-between gap-1 text-[9.5px] leading-tight">
                      <span className="shrink-0 text-zinc-500 dark:text-zinc-400">{isp.isp}</span>
                      <span className="flex items-baseline gap-1 font-mono tabular-nums truncate">
                        {showFields.latency && (
                          <span
                            className={
                              isUnresp
                                ? "text-rose-600 dark:text-rose-400 font-medium"
                                : latWarn
                                  ? severityTone(isp.latencySeverity).text
                                  : notConfigured
                                    ? "text-zinc-400 dark:text-zinc-500"
                                    : "text-zinc-900 dark:text-zinc-100"
                            }
                          >
                            {notConfigured ? (
                              "—"
                            ) : isUnresp ? (
                              "断"
                            ) : (
                              fm.latency(isp.latencyMs).text
                            )}
                          </span>
                        )}
                        {showFields.packetLoss && !notConfigured && !isUnresp && isp.lossPct !== null && isp.lossPct >= 0.1 && (
                          <span
                            className={`text-[9px] ${
                              isp.lossPct >= 3
                                ? "text-rose-600 dark:text-rose-400"
                                : isp.lossPct >= 1
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-zinc-400 dark:text-zinc-500"
                            }`}
                          >
                            {fm.loss(isp.lossPct).text}
                          </span>
                        )}
                      </span>
                    </div>
                    {showRoutes && isp.route && (
                      <div
                        className={`truncate text-[9px] leading-tight ${routeTierClass(isp.route.tier)}`}
                        title={isp.route.label}
                      >
                        {isp.route.short || isp.route.label}
                      </div>
                    )}
                    {settings.showSparklines && isp.trend24h.length > 0 && (
                      <div className="mt-0.5">
                        <IspTrendBars buckets={isp.trend24h} height={8} showTooltip={false} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-zinc-500 dark:text-zinc-400">
                  综合网络
                  {net.scope.targetName && net.scope.mode === "target"
                    ? ` · ${net.scope.targetName}`
                    : ""}
                </span>
                <div className="flex items-center gap-2 font-mono">
                  {showFields.latency && (
                    <span
                      className={
                        net.unresponsive
                          ? "text-rose-600 dark:text-rose-400 font-medium"
                          : net.latencySeverity === "warn" || net.latencySeverity === "critical"
                            ? severityTone(net.latencySeverity).text
                            : "text-zinc-900 dark:text-zinc-100"
                      }
                    >
                      {net.unresponsive ? "无响应" : fm.latency(net.latencyMs).text}
                    </span>
                  )}
                  {showFields.packetLoss && !net.unresponsive && (
                    <span
                      className={
                        (net.lossPct ?? 0) >= 3
                          ? "text-rose-600 dark:text-rose-400"
                          : (net.lossPct ?? 0) >= 1
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-zinc-400 dark:text-zinc-500"
                      }
                    >
                      丢包 {fm.loss(net.lossPct).text}
                    </span>
                  )}
                </div>
              </div>
              {settings.showSparklines && net.trend24h.length > 1 && (
                <LatencySparkline
                  points={sparklinePoints}
                  height={28}
                />
              )}
              {settings.showSparklines && net.trend24h.length === 1 && (
                <IspTrendBars buckets={net.trend24h} height={22} />
              )}
            </div>
          )}
        </div>
      )}

      <button type="button" className="atlas-expand" aria-label={expanded?"收起节点信息":"展开节点信息"}
        aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 6l5 5 5-5"/></svg></button>
      {/* 标签区（支持真实配色与 +N 展开） */}
      {cfg.home.tagsVisible && node.tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          {visibleTags.map((tag) => (
            <TagPill key={`${tag.name}-${tag.href || ""}`} tag={tag} compact onClick={onFilterTag} />
          ))}
          {hiddenTagCount > 0 && (
            <button
              type="button"
              onClick={() => setTagsExpanded(true)}
              className="rounded-md border border-zinc-200 dark:border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
            >
              +{hiddenTagCount}
            </button>
          )}
          {tagsExpanded && node.tags.length > 3 && (
            <button
              type="button"
              onClick={() => setTagsExpanded(false)}
              className="rounded-md px-1 py-0.5 text-[10px] text-zinc-400 hover:text-zinc-700 cursor-pointer"
            >
              收起
            </button>
          )}
        </div>
      )}

      {/* 公开购买报价条（细分割线贴底，无第 6 层嵌套方框） */}
      {node.purchase && <PurchaseBar offer={node.purchase} compact />}
    </article>
  );
});

export function HomePage() {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const settings = useThemeSettings();
  const overviewRes = useResource(ds.overview);
  const netRes = useResource(ds.network);
  const query = useStore(ds.homeQuery);
  const resultsRes = useResource(ds.homeQuery.results);
  const homeView = useStore(ds.preferences.homeView);
  const homeNetwork = useStore(ds.preferences.homeNetwork);
  const homeSort = useStore(ds.preferences.homeSort);
  const realtimeSort = useStore(ds.preferences.homeRealtimeSort);
  const groupSelMode = useStore(ds.preferences.homeGroupSelection);
  const pinnedList = useStore(ds.preferences.pinned);

  // 实时采样可让出主线程，筛选、顺序、权限和首屏变化必须立即显示。
  const sample = useMemo(
    () => ({ list: resultsRes.data?.list, network: netRes.data, query, homeNetwork, cfg }),
    [resultsRes.data?.list, netRes.data, query, homeNetwork, cfg]
  );
  const deferred = useDeferredValue(homeView === "list" ? null : sample) ?? sample;
  const previous = deferred.list;
  const previousCards = deferred !== sample && deferred.query === query &&
    deferred.homeNetwork === homeNetwork && deferred.cfg === cfg ? previous : null;

  const [hoveredRegion, setHoveredRegion] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const pinnedSet = useMemo(() => new Set(pinnedList), [pinnedList]);

  const handleTogglePin = useCallback(
    (sid: string) => {
      ds.preferences.pinned.toggle(sid);
    },
    [ds]
  );

  const toggleTag = useCallback(
    (name: string) => {
      const cur = ds.homeQuery.get().tags ?? [];
      const next = cur.includes(name) ? cur.filter((t) => t !== name) : [...cur, name];
      ds.homeQuery.set({ tags: next });
    },
    [ds]
  );

  // 键盘 `/` 快捷键直达搜索框（不劫持输入框内输入）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  if (resultsRes.availability !== "ok") {
    return (
      <ResourceBanner
        title={fm.availability(resultsRes.availability, resultsRes.error?.code).text}
        detail="当前站点配置暂未开放此节点列表。"
      />
    );
  }
  if (resultsRes.error && !resultsRes.data) {
    return (
      <ResourceBanner
        title="节点数据加载失败"
        detail={fm.error(resultsRes.error).text}
        onRetry={() => resultsRes.refresh()}
      />
    );
  }

  const ov = overviewRes.data;
  const qData = resultsRes.data;
  const isInitialLoading = resultsRes.phase === "loading" && !qData;
  const nodes = qData?.list ?? [];
  const netMap = netRes.data ?? {};
  const selectedGroups = query.groups ?? [];
  const selectedRegions = query.regions ?? [];
  const selectedTags = query.tags ?? [];
  const selectedHealth = query.health ?? [];

  const hasActiveFilters = Boolean(
    query.search ||
      selectedGroups.length ||
      selectedRegions.length ||
      selectedTags.length ||
      selectedHealth.length ||
      (query.status && query.status !== "all") ||
      (query.expiry && query.expiry !== "all")
  );

  const toggleGroup = (id: string) => {
    if (groupSelMode === "single") {
      ds.homeQuery.set({ groups: selectedGroups.includes(id) ? [] : [id] });
    } else {
      const next = selectedGroups.includes(id)
        ? selectedGroups.filter((g) => g !== id)
        : [...selectedGroups, id];
      ds.homeQuery.set({ groups: next });
    }
  };

  const toggleRegion = (code: string) => {
    const next = selectedRegions.includes(code)
      ? selectedRegions.filter((r) => r !== code)
      : [...selectedRegions, code];
    ds.homeQuery.set({ regions: next });
  };

  const toggleHealth = (lvl: NodeView["health"]["level"]) => {
    const next = selectedHealth.includes(lvl)
      ? selectedHealth.filter((h) => h !== lvl)
      : [...selectedHealth, lvl];
    ds.homeQuery.set({ health: next });
  };

  const applySort = (by: SortKey, explicitDir?: "asc" | "desc") => {
    const opt = ds.nodes.sortOptions.find((o) => o.key === by);
    const dir =
      explicitDir ??
      (homeSort.by === by
        ? homeSort.dir === "asc"
          ? "desc"
          : "asc"
        : (opt?.defaultDirection ?? "desc"));
    ds.preferences.homeSort.set({ by, dir });
    ds.homeQuery.set({ sort: { by, dir } });
  };

  const compact = settings.density === "compact";
  // 仅统计可被「清空全部 / homeQuery.reset()」清除的真实筛选条件，避免排序偏好导致「筛选 N」与「清空全部」口径打架
  const advancedFilterCount =
    selectedHealth.length +
    selectedTags.length +
    (query.expiry && query.expiry !== "all" ? 1 : 0);

  const rowPy = compact ? "py-1.5" : "py-2.5";
  const headPy = compact ? "py-2" : "py-2.5";
  const showListNetwork =
    cfg.home.networkHasTargets && (cfg.home.fields.latency || cfg.home.fields.packetLoss);
  const netSortKey: SortKey = cfg.home.fields.latency ? "latency" : "loss";
  const sortArrow = (key: SortKey) => (
    <span className="inline-block w-2.5 text-center" aria-hidden="true">
      {homeSort.by === key ? (homeSort.dir === "asc" ? "↑" : "↓") : ""}
    </span>
  );
  const ariaSortFor = (key: SortKey): "ascending" | "descending" | "none" =>
    homeSort.by === key ? (homeSort.dir === "asc" ? "ascending" : "descending") : "none";

  return (
    <div className="space-y-6">
      {/* 首页概况：左数右图 + 全宽地区快筛 */}
      {ov && (
        <HomeDashboard
          ov={ov}
          networkLoading={netRes.phase === "loading"}
          query={query}
          hasActiveFilters={hasActiveFilters}
          hoveredRegion={hoveredRegion}
          onHoverRegion={setHoveredRegion}
          onToggleRegion={toggleRegion}
          onApplySort={applySort}
        />
      )}

      {/* 极简无框单行目录控制栏（单行排完不折行，高级筛选按需展开，默认零噪声直出节点） */}
      <section aria-label="节点筛选与排序" data-filter-bar="" className="space-y-2">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
          {/* 左：分组药丸（对齐原版截图：全部 N 金色描边激活，线路机/落地机/家宽/建站机带计数） */}
          <div className="ds-no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => ds.homeQuery.set({ groups: [] })}
              className={`h-7 shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                selectedGroups.length === 0
                  ? "obs-pill--active"
                  : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              <span>全部</span>
              <span className="font-mono text-[10.5px] opacity-75 tabular-nums">
                {isInitialLoading ? "—" : (ov?.total ?? nodes.length)}
              </span>
            </button>
            {(qData?.groups ?? [])
              .filter((g) => g.catalogCount > 0)
              .map((g) => {
                const active = selectedGroups.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => toggleGroup(g.id)}
                    className={`h-7 shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "obs-pill--active"
                        : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    <span>{g.name}</span>
                    <span className="font-mono text-[10.5px] opacity-65 tabular-nums">{g.matchedCount}</span>
                  </button>
                );
              })}
          </div>

          {/* 右：搜索（/快捷键）+ 排序 + 按需筛选 + 三网/视图切换（紧凑单排不折行） */}
          <div className="flex w-full sm:w-auto shrink-0 flex-wrap sm:flex-nowrap items-center gap-1">
            <div className="relative min-w-[7.5rem] flex-1 sm:flex-initial">
              <input
                ref={searchRef}
                type="search"
                value={query.search ?? ""}
                onChange={(e) => ds.homeQuery.set({ search: e.target.value })}
                placeholder="搜索节点…"
                className="h-7 w-full sm:w-32 md:w-40 lg:w-52 @[1500px]/main:w-60 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-transparent px-2 sm:pr-6 text-[11.5px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-[var(--obs-gold-border)]"
              />
              {!query.search && (
                <kbd className="pointer-events-none hidden sm:inline-flex absolute right-1.5 top-1/2 -translate-y-1/2 h-4 min-w-4 items-center justify-center rounded border border-zinc-200 dark:border-zinc-800 px-1 font-mono text-[9.5px] text-zinc-400">
                  /
                </kbd>
              )}
            </div>

            <div className="inline-flex h-7 shrink-0 items-center rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-transparent text-[11.5px]">
              <select
                aria-label="排序方式"
                value={homeSort.by}
                onChange={(e) => applySort(e.target.value as SortKey)}
                className="h-full max-w-[6.25rem] bg-transparent pl-1.5 pr-0.5 text-[11.5px] text-zinc-700 dark:text-zinc-300 outline-none cursor-pointer"
              >
                {ds.nodes.sortOptions.map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-white dark:bg-zinc-900">
                    {fm.sort(opt.key).text}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => applySort(homeSort.by, homeSort.dir === "asc" ? "desc" : "asc")}
                className="h-full border-l border-zinc-200/80 dark:border-zinc-800 px-1.5 text-[10.5px] text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
                title={homeSort.dir === "asc" ? "当前升序，点击切降序" : "当前降序，点击切升序"}
                aria-label="切换升序/降序"
              >
                {homeSort.dir === "asc" ? "↑" : "↓"}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
                filtersOpen || advancedFilterCount > 0
                  ? "obs-pill--active"
                  : "border-zinc-200/90 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-[var(--obs-gold-border)]"
              }`}
            >
              <svg
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2.5 4h11M4.5 8h7M6.5 12h3" />
              </svg>
              <span>筛选</span>
              {advancedFilterCount > 0 && (
                <span className="tabular-nums opacity-85">{advancedFilterCount}</span>
              )}
            </button>

            {cfg.home.networkHasTargets && (
              <div className="inline-flex h-7 shrink-0 items-center rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => ds.preferences.homeNetwork.set("isp")}
                  className={`h-full rounded-md px-1.5 font-medium cursor-pointer transition-colors ${
                    homeNetwork === "isp"
                      ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs"
                      : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  三网
                </button>
                <button
                  type="button"
                  onClick={() => ds.preferences.homeNetwork.set("aggregate")}
                  className={`h-full rounded-md px-1.5 font-medium cursor-pointer transition-colors ${
                    homeNetwork === "aggregate"
                      ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs"
                      : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  综合
                </button>
              </div>
            )}

            <div className="inline-flex h-7 shrink-0 items-center rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 p-0.5">
              <button
                type="button"
                onClick={() => ds.preferences.homeView.set("card")}
                title="卡片视图"
                aria-label="卡片视图"
                className={`inline-flex h-full w-6 items-center justify-center rounded-md cursor-pointer transition-colors ${
                  homeView === "card"
                    ? "obs-pill--active"
                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <rect x="2" y="2" width="5" height="5" rx="1" />
                  <rect x="9" y="2" width="5" height="5" rx="1" />
                  <rect x="2" y="9" width="5" height="5" rx="1" />
                  <rect x="9" y="9" width="5" height="5" rx="1" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => ds.preferences.homeView.set("list")}
                title="列表视图"
                aria-label="列表视图"
                className={`inline-flex h-full w-6 items-center justify-center rounded-md cursor-pointer transition-colors ${
                  homeView === "list"
                    ? "obs-pill--active"
                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                  <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        {/* 按需展开的高级筛选面板（保留全部专业筛选能力：健康四态 / 到期 / 置顶 / 实时排序 / 多选分组 / 标签目录） */}
        {filtersOpen && (
          <div className="ds-surface rounded-xl border p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {HEALTH_FILTERS.map((hf) => {
                  const cnt = qData?.counts.health[hf.id] ?? 0;
                  const active = selectedHealth.includes(hf.id);
                  return (
                    <button
                      key={hf.id}
                      type="button"
                      onClick={() => toggleHealth(hf.id)}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        active
                          ? hf.id === "ok"
                            ? "border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                            : severityTone(hf.id).badge
                          : "border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${severityTone(hf.id).dot}`} />
                      <span>{hf.label}</span>
                      <span className="tabular-nums opacity-70">{cnt}</span>
                    </button>
                  );
                })}
              </div>

              <select
                aria-label="按到期筛选"
                value={query.expiry ?? "all"}
                onChange={(e) => ds.homeQuery.set({ expiry: e.target.value as ExpiryFilter })}
                className="h-7 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 text-xs text-zinc-700 dark:text-zinc-300"
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} ({qData?.counts.expiry[opt.id] ?? 0})
                  </option>
                ))}
              </select>

              <button
                type="button"
                aria-pressed={Boolean(query.pinnedFirst)}
                onClick={() => ds.homeQuery.set({ pinnedFirst: !query.pinnedFirst })}
                className={`h-7 rounded-md border px-2 text-xs font-medium transition-colors cursor-pointer ${
                  query.pinnedFirst
                    ? "border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                    : "border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400"
                }`}
              >
                ★ 置顶优先 ({qData?.counts.pinned ?? 0})
              </button>

              <button
                type="button"
                aria-pressed={realtimeSort}
                onClick={() => {
                  const next = !realtimeSort;
                  ds.preferences.homeRealtimeSort.set(next);
                  ds.homeQuery.set({ realtimeSort: next });
                }}
                className={`h-7 rounded-md border px-2 text-xs font-medium transition-colors cursor-pointer ${
                  realtimeSort
                    ? "border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                    : "border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400"
                }`}
                title="开启后按实时指标每 10 秒自动重排"
              >
                实时排序
              </button>

              {(qData?.groups.filter((g) => g.catalogCount > 0).length ?? 0) > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    ds.preferences.homeGroupSelection.set(
                      groupSelMode === "single" ? "multiple" : "single"
                    )
                  }
                  className="h-7 rounded-md border border-zinc-200 dark:border-zinc-800 px-2 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                >
                  {groupSelMode === "multiple" ? "多选分组" : "单选分组"}
                </button>
              )}

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => ds.homeQuery.reset()}
                  className="ml-auto h-7 rounded-md px-2 text-xs text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
                >
                  清空全部
                </button>
              )}
            </div>

            {cfg.home.tagsVisible && (qData?.tags.length ?? 0) > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 dark:border-zinc-800/80 pt-2">
                <span className="shrink-0 text-[11px] text-zinc-400">标签</span>
                {qData!.tags.map((t) => {
                  const active = selectedTags.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTag(t.id)}
                      className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        active
                          ? "border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                          : "border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-zinc-400"
                      }`}
                    >
                      {t.name} <span className="opacity-65 tabular-nums">{t.matchedCount}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 节点主体区：首次加载 / 空态 / 卡片网格 / 可排序列表 */}
      {isInitialLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="min-h-[420px] flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400 ds-delayed-loading"
        >
          正在加载节点数据…
        </div>
      ) : nodes.length === 0 ? (
        <ResourceBanner
          title={hasActiveFilters ? "没有符合当前筛选条件的节点" : "暂无可展示的节点"}
          detail={hasActiveFilters ? "可清除部分筛选条件后重试。" : "请稍候或联系站点管理员。"}
          actionLabel={hasActiveFilters ? "清空筛选" : "刷新数据"}
          onRetry={() => (hasActiveFilters ? ds.homeQuery.reset() : resultsRes.refresh())}
        />
      ) : homeView === "list" ? (
        <div
          className={`ds-surface overflow-x-auto rounded-xl ${
            cfg.home.listStyle === "split" ? "border-0 bg-transparent!" : "border"
          }`}
        >
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-200/80 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400">
                <th className={`${headPy} pl-4 pr-2 font-medium`} aria-sort={ariaSortFor("name")}>
                  <button type="button" onClick={() => applySort("name")} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                    <span>节点</span>
                    {sortArrow("name")}
                  </button>
                </th>
                <th className={`px-2 ${headPy} font-medium`} aria-sort={ariaSortFor("cpu")}>
                  <button type="button" onClick={() => applySort("cpu")} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                    <span>CPU</span>
                    {sortArrow("cpu")}
                  </button>
                </th>
                <th className={`px-2 ${headPy} font-medium`} aria-sort={ariaSortFor("memory")}>
                  <button type="button" onClick={() => applySort("memory")} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                    <span>内存</span>
                    {sortArrow("memory")}
                  </button>
                </th>
                <th className={`px-2 ${headPy} font-medium`} aria-sort={ariaSortFor("disk")}>
                  <button type="button" onClick={() => applySort("disk")} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                    <span>硬盘</span>
                    {sortArrow("disk")}
                  </button>
                </th>
                <th className={`px-2 ${headPy} font-medium`} aria-sort={ariaSortFor("outSpeed")}>
                  <button type="button" onClick={() => applySort("outSpeed")} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                    <span>实时速率</span>
                    {sortArrow("outSpeed")}
                  </button>
                </th>
                <th className={`px-2 ${headPy} font-medium`} aria-sort={ariaSortFor("remainingTraffic")}>
                  <button type="button" onClick={() => applySort("remainingTraffic")} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                    <span>流量</span>
                    {sortArrow("remainingTraffic")}
                  </button>
                </th>
                {showListNetwork && (
                  <th className={`px-2 ${headPy} font-medium`} aria-sort={ariaSortFor(netSortKey)}>
                    <button type="button" onClick={() => applySort(netSortKey)} className="inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                      <span>网络</span>
                      {sortArrow(netSortKey)}
                    </button>
                  </th>
                )}
                <th
                  className={`${headPy} pl-2 pr-4 text-right font-medium`}
                  aria-sort={cfg.home.fields.expireTime ? ariaSortFor("expiry") : undefined}
                >
                  {cfg.home.fields.expireTime ? (
                    <button type="button" onClick={() => applySort("expiry")} className="inline-flex items-center justify-end gap-0.5 whitespace-nowrap cursor-pointer hover:text-zinc-900 dark:hover:text-zinc-100">
                      <span>到期 / 置顶</span>
                      {sortArrow("expiry")}
                    </button>
                  ) : (
                    <span>置顶</span>
                  )}
                </th>
              </tr>
            </thead>
            <tbody
              className={
                cfg.home.listStyle === "split"
                  ? "divide-y divide-transparent"
                  : "divide-y divide-zinc-100 dark:divide-zinc-800/80"
              }
            >
              {nodes.map((node) => {
                const net = netMap[node.sid];
                const tone = severityTone(node.health.level);
                const canDetail = node.detailAvailability === "ok" && cfg.pages.includes("node");
                const fullest = node.fullestDisk?.percent ?? node.disk?.usage ?? null;
                const fullestSeverity =
                  fullest === null
                    ? "unknown"
                    : fullest >= 90
                      ? "critical"
                      : fullest >= 80
                        ? "warn"
                        : "ok";
                const isPinned = pinnedSet.has(node.sid);
                return (
                  <tr
                    key={node.sid}
                    className="hover:bg-zinc-50/80 dark:hover:bg-zinc-900/60 transition-colors"
                  >
                    <td className={`${rowPy} pl-4 pr-2`}>
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
                        <RegionIcon region={node.region} size="sm" title={fm.region(node.region, "short").text} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {canDetail ? (
                              <a
                                href={ds.router.href("node", { sid: node.sid })}
                                className="font-medium text-zinc-950 dark:text-zinc-50 hover:underline truncate max-w-[12rem] lg:max-w-[18rem] @[1400px]/main:max-w-[26rem]"
                              >
                                {node.name}
                              </a>
                            ) : (
                              <span className="font-medium text-zinc-950 dark:text-zinc-50 truncate max-w-[12rem] lg:max-w-[18rem] @[1400px]/main:max-w-[26rem]">
                                {node.name}
                              </span>
                            )}
                            {node.protocol && (
                              <span className="rounded border border-zinc-200 dark:border-zinc-700 px-1 text-[9px] font-mono text-zinc-500">
                                {fm.protocol(node.protocol).text}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-400 truncate max-w-[14rem] lg:max-w-[20rem] @[1400px]/main:max-w-[28rem]">
                            {fm.region(node.region, "short").text}
                            {node.groups.length > 0 ? ` · ${node.groups.map((g) => g.name).join("/")}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={`px-2 ${rowPy}`}>
                      <div className="inline-flex items-center gap-2">
                        <NumCell
                          value={fm.percent(node.cpu.usage)}
                          className={
                            node.online && (node.cpu.severity === "critical" || node.cpu.severity === "warn")
                              ? severityTone(node.cpu.severity).text
                              : "text-zinc-900 dark:text-zinc-100"
                          }
                        />
                        <div className="hidden @[1280px]/main:block w-14">
                          <MetricBar
                            percent={node.cpu.usage}
                            severity={node.online ? node.cpu.severity : "offline"}
                            heightClass="h-[4px]"
                            accent="gold"
                          />
                        </div>
                      </div>
                    </td>
                    <td className={`px-2 ${rowPy}`}>
                      <div className="inline-flex items-center gap-2">
                        <NumCell
                          value={fm.percent(node.memory?.usage)}
                          className={
                            node.online &&
                            node.memory &&
                            (node.memory.severity === "critical" || node.memory.severity === "warn")
                              ? severityTone(node.memory.severity).text
                              : "text-zinc-900 dark:text-zinc-100"
                          }
                        />
                        <div className="hidden @[1280px]/main:block w-14">
                          <MetricBar
                            percent={node.memory?.usage ?? null}
                            severity={node.online ? (node.memory?.severity ?? "unknown") : "offline"}
                            heightClass="h-[4px]"
                            accent="blue"
                          />
                        </div>
                      </div>
                    </td>
                    <td className={`px-2 ${rowPy}`}>
                      <div className="inline-flex items-center gap-2">
                        <NumCell
                          value={fm.percent(fullest)}
                          className={
                            node.online && (fullestSeverity === "critical" || fullestSeverity === "warn")
                              ? severityTone(fullestSeverity).text
                              : "text-zinc-900 dark:text-zinc-100"
                          }
                        />
                        <div className="hidden @[1280px]/main:block w-14">
                          <MetricBar
                            percent={fullest}
                            severity={node.online ? fullestSeverity : "offline"}
                            heightClass="h-[4px]"
                            accent="purple"
                          />
                        </div>
                      </div>
                    </td>
                    <td className={`px-2 ${rowPy} font-mono text-[11px]`}>
                      <div>↓ <NumCell value={fm.speed(node.net.outSpeed)} /></div>
                      <div className="text-zinc-400">↑ <NumCell value={fm.speed(node.net.inSpeed)} /></div>
                    </td>
                    <td className={`px-2 ${rowPy} font-mono text-[11px] whitespace-nowrap`}>
                      {node.traffic.readState === "ok" ? (
                        <>
                          <span>{fm.bytes(node.traffic.used, node.traffic.unitBase).text}</span>
                          {!node.traffic.unlimited && node.traffic.limit !== null ? (
                            <span className="text-zinc-400 dark:text-zinc-500">
                              {" / "}
                              {fm.bytes(node.traffic.limit, node.traffic.unitBase).text}
                            </span>
                          ) : (
                            <span className="text-zinc-400 dark:text-zinc-500"> · 不限</span>
                          )}
                          {node.traffic.overLimit && node.traffic.usedToLimitRatio !== null && (
                            <span className="ml-1 font-semibold text-rose-600 dark:text-rose-400">
                              ({fm.ratio(node.traffic.usedToLimitRatio).text})
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-zinc-400 dark:text-zinc-500">
                          {node.traffic.readState === "loading" || node.traffic.readState === "pending"
                            ? fm.trafficState(node.traffic).text
                            : "--"}
                        </span>
                      )}
                    </td>
                    {showListNetwork && (
                      <td className={`px-2 ${rowPy} font-mono text-[11px] whitespace-nowrap`}>
                        {net ? (
                          net.unresponsive ? (
                            <span className="text-rose-600 dark:text-rose-400 font-medium">无响应</span>
                          ) : homeNetwork === "isp" && net.isps.length > 0 ? (
                            <>
                              <span className="hidden @[1280px]/main:inline-flex items-baseline gap-2.5">
                                {net.isps.map((isp) => {
                                  const notConfigured =
                                    isp.targetCount === 0 &&
                                    isp.state !== "loading" &&
                                    isp.state !== "refresh-failed";
                                  const isUnresp = !notConfigured && isp.unresponsive === true;
                                  const latWarn =
                                    !notConfigured &&
                                    !isUnresp &&
                                    (isp.latencySeverity === "warn" || isp.latencySeverity === "critical");
                                  return (
                                    <span key={isp.code} className="inline-flex items-baseline gap-1">
                                      <span className="font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                                        {isp.isp}
                                      </span>
                                      <span
                                        className={
                                          isUnresp
                                            ? "text-rose-600 dark:text-rose-400 font-medium"
                                            : latWarn
                                              ? severityTone(isp.latencySeverity).text
                                              : notConfigured
                                                ? "text-zinc-400 dark:text-zinc-500"
                                                : "text-zinc-900 dark:text-zinc-100"
                                        }
                                      >
                                        {notConfigured ? (
                                          "未配置"
                                        ) : isUnresp ? (
                                          "无响应"
                                        ) : cfg.home.fields.latency ? (
                                          fm.latency(isp.latencyMs).text
                                        ) : (
                                          fm.loss(isp.lossPct).text
                                        )}
                                      </span>
                                      {cfg.home.fields.latency &&
                                        cfg.home.fields.packetLoss &&
                                        !notConfigured &&
                                        !isUnresp &&
                                        (isp.lossPct ?? 0) >= 1 && (
                                          <span
                                            className={`text-[10px] ${
                                              (isp.lossPct ?? 0) >= 3
                                                ? "text-rose-600 dark:text-rose-400"
                                                : "text-amber-600 dark:text-amber-400"
                                            }`}
                                          >
                                            {fm.loss(isp.lossPct).text}
                                          </span>
                                        )}
                                    </span>
                                  );
                                })}
                              </span>
                              <span className="inline-flex @[1280px]/main:hidden items-baseline gap-1.5">
                                {cfg.home.fields.latency && (
                                  <span
                                    className={
                                      net.latencySeverity === "warn" || net.latencySeverity === "critical"
                                        ? severityTone(net.latencySeverity).text
                                        : "text-zinc-900 dark:text-zinc-100"
                                    }
                                  >
                                    <NumCell value={fm.latency(net.latencyMs)} />
                                  </span>
                                )}
                                {cfg.home.fields.packetLoss && (
                                  <span
                                    className={
                                      (net.lossPct ?? 0) >= 3 || net.lossSeverity === "critical"
                                        ? "text-rose-600 dark:text-rose-400"
                                        : (net.lossPct ?? 0) >= 1 || net.lossSeverity === "warn"
                                          ? "text-amber-600 dark:text-amber-400"
                                          : "text-zinc-400 dark:text-zinc-500"
                                    }
                                  >
                                    {fm.loss(net.lossPct).text}
                                  </span>
                                )}
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-baseline gap-1.5">
                              {cfg.home.fields.latency && (
                                <span
                                  className={
                                    net.latencySeverity === "warn" || net.latencySeverity === "critical"
                                      ? severityTone(net.latencySeverity).text
                                      : "text-zinc-900 dark:text-zinc-100"
                                  }
                                >
                                  <NumCell value={fm.latency(net.latencyMs)} />
                                </span>
                              )}
                              {cfg.home.fields.packetLoss && (
                                <span
                                  className={
                                    (net.lossPct ?? 0) >= 3 || net.lossSeverity === "critical"
                                      ? "text-rose-600 dark:text-rose-400"
                                      : (net.lossPct ?? 0) >= 1 || net.lossSeverity === "warn"
                                        ? "text-amber-600 dark:text-amber-400"
                                        : "text-zinc-400 dark:text-zinc-500"
                                  }
                                >
                                  {fm.loss(net.lossPct).text}
                                </span>
                              )}
                            </span>
                          )
                        ) : (
                          <span className="text-zinc-400 dark:text-zinc-500">--</span>
                        )}
                      </td>
                    )}
                    <td className={`${rowPy} pl-2 pr-4 text-right`}>
                      <div className="inline-flex items-center gap-1.5">
                        {cfg.home.fields.expireTime && node.expiry.state !== "unset" && (
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                              node.expiry.severity === "critical" || node.expiry.severity === "warn"
                                ? severityTone(node.expiry.severity).badge
                                : "border-transparent text-zinc-500 dark:text-zinc-400 bg-zinc-100/80 dark:bg-zinc-800/80"
                            }`}
                            title={fm.expiry(node.expiry, "date").fullText}
                          >
                            {fm.expiry(node.expiry, "remaining").text}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => ds.preferences.pinned.toggle(node.sid)}
                          title={isPinned ? "取消本机置顶" : "本机置顶此节点"}
                          aria-label={isPinned ? "取消置顶" : "置顶"}
                          aria-pressed={isPinned}
                          className={`cursor-pointer text-xs transition-colors ${
                            isPinned
                              ? "text-zinc-900 dark:text-zinc-100"
                              : "text-zinc-300 dark:text-zinc-600 hover:text-zinc-600 dark:hover:text-zinc-400"
                          }`}
                        >
                          ★
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className={`obs-node-grid ${compact ? "is-compact" : ""}`}
        >
          {nodes.map((node, i) => {
            const old = previousCards?.[i];
            const net = netMap[node.sid];
            const oldNet = deferred.network?.[node.sid];
            const defer = old && node.sid === old.sid && node.detailAvailability === old.detailAvailability &&
              node.online === old.online && node.health.level === old.health.level &&
              net?.availability === oldNet?.availability;
            return (
              <NodeCard
                key={node.sid}
                node={defer ? old : node}
                net={defer ? oldNet : net}
                pinned={pinnedSet.has(node.sid)}
                compact={compact}
                onTogglePin={handleTogglePin}
                onFilterTag={toggleTag}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
