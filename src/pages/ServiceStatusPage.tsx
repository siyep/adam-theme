import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PublicServiceValue,
  ServiceHistoryBucket,
  ServiceIncident,
  ServiceRange,
  ServiceStatusDetail
} from "../dstatus-theme";
import { getSdk, NumCell, ResourceBanner, useResource, useStore } from "../sdk";
import { InteractiveChart } from "../components/InteractiveChart";

const RANGES: Array<{ id: ServiceRange; label: string }> = [
  { id: "24h", label: "24 小时" },
  { id: "7d", label: "7 天" },
  { id: "90d", label: "90 天" }
];

function serviceStateTone(state: PublicServiceValue["state"]): {
  dot: string;
  badge: string;
  banner: string;
  label: string;
} {
  switch (state) {
    case "operational":
      return {
        dot: "bg-emerald-500",
        badge:
          "border-emerald-600/30 dark:border-emerald-400/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
        banner: "",
        label: "运行正常"
      };
    case "degraded":
      return {
        dot: "bg-amber-500",
        badge: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35",
        banner:
          "bg-linear-to-b from-amber-500/[0.06] to-amber-500/[0.02] ring-1 ring-inset ring-amber-500/25",
        label: "响应波动"
      };
    case "outage":
      return {
        dot: "bg-rose-500",
        badge: "bg-rose-500/12 text-rose-800 dark:text-rose-300 border-rose-500/35",
        banner:
          "bg-linear-to-b from-rose-500/[0.06] to-rose-500/[0.02] ring-1 ring-inset ring-rose-500/25",
        label: "服务中断"
      };
    default:
      return {
        dot: "bg-zinc-400",
        badge: "bg-zinc-500/10 text-zinc-700 dark:text-zinc-300 border-zinc-400/30 dark:border-zinc-700",
        banner: "",
        label: "待探测"
      };
  }
}

function bucketColor(b: ServiceHistoryBucket): string {
  if (b.quality === "no-data" || b.state === "unknown") return "bg-zinc-200 dark:bg-zinc-800/85";
  if (b.quality === "critical" || b.state === "outage") return "bg-[var(--obs-red)]";
  if (b.quality === "degraded" || b.state === "degraded") return "bg-[var(--obs-gold)]";
  return "bg-[var(--obs-mint)]";
}

function incidentDotColor(inc: ServiceIncident): string {
  if (inc.status === "ongoing") {
    return inc.kind === "degraded" ? "bg-[var(--obs-gold)]" : "bg-[var(--obs-red)]";
  }
  return "bg-zinc-400 dark:bg-zinc-600";
}

function ServiceLegend() {
  return (
    <span className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-[2px] bg-[var(--obs-mint)]" />
        正常
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-[2px] bg-[var(--obs-gold)]" />
        波动
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-[2px] bg-[var(--obs-red)]" />
        故障
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-[2px] bg-zinc-200 dark:bg-zinc-800" />
        无数据
      </span>
    </span>
  );
}

function StaleInlineNotice({
  message,
  loading,
  onRetry
}: {
  message: string;
  loading: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300"
    >
      <span>{message}</span>
      <button
        type="button"
        disabled={loading}
        onClick={onRetry}
        className="shrink-0 rounded-md border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-medium hover:bg-amber-500/10 transition-colors cursor-pointer disabled:opacity-50"
      >
        {loading ? "刷新中…" : "立即刷新"}
      </button>
    </div>
  );
}

function HealthHistoryStrip({
  buckets,
  startLabel,
  endLabel,
  focusable = true,
  showAxis = true
}: {
  buckets: ServiceHistoryBucket[];
  startLabel: string;
  endLabel: string;
  focusable?: boolean;
  showAxis?: boolean;
}) {
  const fm = getSdk().format;
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  useEffect(() => {
    setActiveIdx(null);
  }, [buckets]);

  if (!buckets.length) {
    return (
      <div className="flex h-6 w-full items-center justify-center rounded-md border border-dashed border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-400">
        暂无状态历史样本
      </div>
    );
  }

  const hovered = activeIdx !== null ? (buckets[activeIdx] ?? null) : null;

  const formatBucketSummary = (b: ServiceHistoryBucket) =>
    `${fm.dateTimeRange(b.startAt, b.endAt).text} · 可用 ${fm.percent(b.availabilityPct, 2).text} · 覆盖 ${fm.percent(b.coveragePct).text} · 响应 ${fm.latency(b.latencyMs).text}`;

  return (
    <div onMouseLeave={() => setActiveIdx(null)}>
      <div className="flex h-6 w-full items-stretch gap-[2px]">
        {buckets.map((b, idx) => {
          const summary = formatBucketSummary(b);
          return (
            <div
              key={b.startAt || idx}
              tabIndex={focusable ? 0 : undefined}
              role={focusable ? "img" : undefined}
              aria-label={focusable ? summary : undefined}
              onMouseEnter={() => setActiveIdx(idx)}
              onFocus={focusable ? () => setActiveIdx(idx) : undefined}
              onBlur={
                focusable
                  ? () => setActiveIdx((cur) => (cur === idx ? null : cur))
                  : undefined
              }
              className={`flex-1 rounded-[2px] transition-opacity ${bucketColor(b)} ${
                activeIdx !== null && activeIdx !== idx ? "opacity-55" : "opacity-100"
              } ${
                focusable
                  ? "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-100"
                  : ""
              }`}
              title={summary}
            />
          );
        })}
      </div>
      {showAxis ? (
        <div className="mt-1.5 flex h-4 items-center justify-between gap-2 text-[11px] text-zinc-400 dark:text-zinc-500 overflow-hidden">
          <span className="shrink-0">{startLabel}</span>
          {hovered && (
            <span className="min-w-0 truncate font-mono text-zinc-600 dark:text-zinc-300">
              {formatBucketSummary(hovered)}
            </span>
          )}
          <span className="shrink-0">{endLabel}</span>
        </div>
      ) : hovered ? (
        <div className="mt-1 h-4 truncate font-mono text-[10.5px] text-zinc-600 dark:text-zinc-300">
          {formatBucketSummary(hovered)}
        </div>
      ) : null}
    </div>
  );
}

function ServiceDetailView({ serviceKey }: { serviceKey: string }) {
  const ds = getSdk();
  const fm = ds.format;
  const route = useStore(ds.router.route);
  const urlRange = route.params.query?.range;
  const initialRange: ServiceRange =
    urlRange === "24h" || urlRange === "90d" ? urlRange : "7d";
  const [range, setRange] = useState<ServiceRange>(initialRange);
  const [showBrief, setShowBrief] = useState(false);
  const [showAllIncidents, setShowAllIncidents] = useState(false);

  useEffect(() => {
    if (urlRange === "24h" || urlRange === "7d" || urlRange === "90d") {
      setRange(urlRange);
    }
  }, [urlRange]);

  useEffect(() => {
    setShowBrief(false);
    setShowAllIncidents(false);
  }, [serviceKey]);

  const selectRange = (next: ServiceRange) => {
    setRange(next);
    ds.router.navigate(
      ds.router.href("service-status", { key: serviceKey, query: { range: next } }),
      { replace: true }
    );
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      const idx = RANGES.findIndex((r) => r.id === range);
      if (e.key === "ArrowLeft" && idx > 0) selectRange(RANGES[idx - 1].id);
      if (e.key === "ArrowRight" && idx < RANGES.length - 1) selectRange(RANGES[idx + 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [range, serviceKey]);

  const detailStore = useMemo(
    () => ds.serviceStatus.service(serviceKey).history(range),
    [ds, serviceKey, range]
  );
  const res = useResource(detailStore);

  // 按 serviceKey 缓存最近一次有效详情：切换 24h / 7d / 90d 时保住页面布局零塌陷，换服务或失权立即清空
  const lastDataRef = useRef<{ key: string; data: ServiceStatusDetail } | null>(null);
  if (res.availability !== "ok") {
    if (lastDataRef.current?.key === serviceKey) lastDataRef.current = null;
  } else if (res.data) {
    lastDataRef.current = { key: serviceKey, data: res.data };
  }

  if (res.availability !== "ok") {
    return (
      <ResourceBanner
        title={fm.availability(res.availability, res.error?.code).text}
        detail="该公开服务不存在或暂不可访问。"
        actionLabel="返回服务状态总览"
        onRetry={() => ds.router.navigate(ds.router.href("service-status"))}
      />
    );
  }

  const keepPrevious =
    res.phase === "loading" ||
    (Boolean(res.error) && lastDataRef.current?.data.range === range);
  const displayedData =
    res.data ?? (keepPrevious && lastDataRef.current?.key === serviceKey ? lastDataRef.current.data : null);

  if (res.error && !displayedData) {
    return (
      <ResourceBanner
        title="服务详情加载失败"
        detail={fm.error(res.error).text}
        onRetry={() => void res.refresh()}
      />
    );
  }
  if (!displayedData) {
    if (res.phase === "ready") {
      return (
        <ResourceBanner
          title="未找到该公开服务的运行记录"
          detail="该服务可能已关闭公开展示或尚未产生观测样本。"
          actionLabel="返回服务状态总览"
          onRetry={() => ds.router.navigate(ds.router.href("service-status"))}
        />
      );
    }
    return (
      <div className="w-full space-y-5" aria-busy="true" aria-label="正在加载服务详情">
        <div className="flex items-center justify-between">
          <span className="obs-skeleton inline-block h-5 w-28 rounded" />
          <span className="obs-skeleton inline-block h-7 w-40 rounded-lg" />
        </div>
        <section className="obs-panel ds-surface relative rounded-xl border p-5 space-y-4">
          <div className="obs-sheen-clip" aria-hidden="true">
            <span className="obs-sheen-line" />
          </div>
          <div className="obs-eyebrow-bar">
            <span className="obs-eyebrow-num">03</span>
            <span>SERVICE DETAIL</span>
            <span className="obs-eyebrow-rule" aria-hidden="true" />
          </div>
          <span className="obs-skeleton block h-6 w-48 rounded" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-zinc-200/60 dark:border-zinc-800/75">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="space-y-2">
                <span className="obs-skeleton block h-3 w-16 rounded" />
                <span className="obs-skeleton block h-6 w-24 rounded" />
              </div>
            ))}
          </div>
        </section>
        <section className="obs-panel ds-surface relative rounded-xl border p-4 space-y-3">
          <span className="obs-skeleton block h-4 w-32 rounded" />
          <span className="obs-skeleton block h-8 w-full rounded" />
        </section>
      </div>
    );
  }

  const d = displayedData;
  const activeRange = d.range;
  const isRangeLoading = res.phase === "loading";
  const tone = serviceStateTone(d.service.state);
  const timeLabels = d.latencySeries.t.map((ms) =>
    fm.dateTime(Math.floor(ms / 1000), activeRange === "90d" ? "date" : "datetime").text
  );
  const briefIncidents = d.incidents.filter((i) => i.brief);
  const hasMoreNotable = d.notableIncidents.length > 10;
  const visibleNotable = showAllIncidents
    ? d.notableIncidents
    : d.notableIncidents.slice(0, 10);
  const visibleIncidents = [...visibleNotable, ...(showBrief ? briefIncidents : [])];
  const showStaleNotice = Boolean(res.error) || (res.freshness === "stale" && !isRangeLoading);

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href={ds.router.href("service-status")}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-[var(--obs-gold)] dark:text-zinc-400 transition-colors"
        >
          ← 返回服务状态总览
        </a>
        <div
          role="tablist"
          aria-label="统计时间范围"
          className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-0.5 text-xs"
        >
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={range === r.id}
              onClick={() => selectRange(r.id)}
              className={`rounded-md px-3 py-1 font-medium transition-colors cursor-pointer ${
                range === r.id
                  ? "obs-pill--active font-semibold"
                  : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {showStaleNotice && (
        <StaleInlineNotice
          message={
            res.error
              ? `数据刷新失败（${fm.error(res.error).text}），当前展示最近一次成功结果。`
              : "当前展示为缓存数据，可能尚未同步最新探测状态。"
          }
          loading={isRangeLoading}
          onRetry={() => void res.refresh()}
        />
      )}

      <div
        aria-busy={isRangeLoading}
        className={`space-y-5 transition-opacity duration-150 ${
          isRangeLoading ? "opacity-60" : "opacity-100"
        }`}
      >
        {/* 服务头部（观测台面板顶缘流光发丝 + 扫光束 + 状态徽章 + 4 项 KPI 细线分隔） */}
        <section className={`obs-panel ds-surface relative rounded-xl border p-5 ${tone.banner}`}>
          <div className="obs-sheen-clip" aria-hidden="true">
            <span className="obs-sheen-line" />
          </div>
          <div className="relative z-[1] flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="obs-eyebrow-bar">
                <span className="obs-eyebrow-num">03</span>
                <span>SERVICE DETAIL</span>
                <span className="obs-eyebrow-rule" aria-hidden="true" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`obs-signal-orb ${d.service.state === "outage" ? "is-off" : ""}`} aria-hidden="true">
                  <span className={`obs-signal-core ${tone.dot}`} />
                </span>
                <h1 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {d.service.name}
                </h1>
                <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${tone.badge}`}>
                  {fm.serviceStatus(d.service, "label").text || tone.label}
                </span>
              </div>
              {d.service.description && (
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  {d.service.description}
                </p>
              )}
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {fm.serviceStatus(d.service, "message").text}
                {d.service.checkedAt && (
                  <span className="ml-2 font-mono text-[11px]">
                    · 最近探测：{fm.relative(d.service.checkedAt).text}
                  </span>
                )}
              </p>
            </div>
            <span className="font-mono text-[11px] text-zinc-400">
              窗口：{fm.dateTimeRange(d.startAt, d.endAt).text}
            </span>
          </div>

          {/* 4 项统计汇总：细线分隔 + 开放 4 列网格 */}
          <div className="relative z-[1] mt-4 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-zinc-200/80 dark:border-zinc-800/80 pt-4 sm:grid-cols-4">
            <div>
              <span className="obs-m-k block">区间可用率</span>
              <div className="mt-1 text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                <NumCell value={fm.percent(d.summary.availabilityPct, 2)} align="left" />
              </div>
              {!d.summary.representative && (
                <span className="mt-0.5 block text-[10px] text-amber-600 dark:text-amber-400">
                  样本覆盖率不足 80%
                </span>
              )}
            </div>
            <div>
              <span className="obs-m-k block">观测覆盖率</span>
              <div className="mt-1 text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                <NumCell value={fm.percent(d.summary.coveragePct, 1)} align="left" />
              </div>
            </div>
            <div>
              <span className="obs-m-k block">平均响应时间</span>
              <div className="mt-1 text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                <NumCell value={fm.latency(d.summary.latencyMs)} align="left" />
              </div>
            </div>
            <div>
              <span className="obs-m-k block">故障次数</span>
              <div className="mt-1 text-lg font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                {d.summary.incidentCount} 次
              </div>
            </div>
          </div>
        </section>

        {/* 分桶健康条（观测台面板，图例置于标题栏，底部轴悬停读数 0.0px 零位移） */}
        <section className="obs-panel ds-surface relative rounded-xl border p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              状态时间条（
              {activeRange === "24h"
                ? "逐小时"
                : activeRange === "7d"
                  ? "7 天 168 小时"
                  : "90 天逐日"}
              ）
            </h2>
            <ServiceLegend />
          </div>
          <HealthHistoryStrip
            buckets={d.history}
            startLabel={fm.dateTime(d.startAt, activeRange === "90d" ? "date" : "datetime").text}
            endLabel="现在"
          />
        </section>

        {/* 响应时间折线图与故障记录（超宽模式并列双栏，常规宽度单栏对齐官方体验） */}
        <div className="grid grid-cols-1 @[1760px]/main:grid-cols-[minmax(0,1.45fr)_minmax(340px,1fr)] gap-4 items-start">
        {/* 响应时间交互折线图（遵循主题 accentColor） */}
        <section className="obs-panel ds-surface relative min-w-0 rounded-xl border p-4 sm:p-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            响应时间走势
          </h2>
          <InteractiveChart
            labels={timeLabels}
            series={[
              {
                id: "latency",
                label: "平均响应",
                values: d.latencySeries.latencyMs,
                color: "var(--ds-accent)"
              }
            ]}
            min={0}
            height={196}
            formatValue={(v) => fm.latency(v).text}
            emptyText="所选窗口内尚无有效响应耗时样本"
          />
        </section>

        {/* 主要故障记录与短暂波动合并行 */}
        <section className="obs-panel ds-surface relative min-w-0 rounded-xl border p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              故障与异常记录
            </h2>
            {d.briefIncidentCount > 0 && (
              <button
                type="button"
                onClick={() => setShowBrief((v) => !v)}
                className="text-xs text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
              >
                {showBrief
                  ? "收起短暂波动"
                  : `另有 ${d.briefIncidentCount} 次短暂波动（< 5 分钟）`}
              </button>
            )}
          </div>

          {visibleIncidents.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-400">所选窗口内无主要故障记录。</p>
          ) : (
            <>
              <div className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {visibleIncidents.map((inc, i) => (
                  <div
                    key={`${inc.startedAt}-${i}`}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${incidentDotColor(inc)}`} />
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">
                        {fm.serviceIncident(inc, "short").text}
                      </span>
                      {inc.brief && (
                        <span className="rounded border border-zinc-200 dark:border-zinc-700 px-1.5 py-0 text-[10px] text-zinc-500">
                          短暂波动
                        </span>
                      )}
                      <span className="text-zinc-500 dark:text-zinc-400">
                        {fm.serviceIncident(inc, "message").text}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-zinc-400">
                      {fm.serviceIncident(inc, "span").text}
                    </span>
                  </div>
                ))}
              </div>
              {hasMoreNotable && (
                <div className="mt-3 border-t border-zinc-100 dark:border-zinc-800/80 pt-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllIncidents((v) => !v)}
                    className="rounded-md px-3 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                  >
                    {showAllIncidents
                      ? "收起部分故障记录"
                      : `展开全部 ${d.notableIncidents.length} 起故障`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
        </div>
      </div>
    </div>
  );
}

/** 紧凑单行服务空态行：严格对齐 Colex 截图 3 服务行高度与节奏，拒绝整屏大空盒 */
function ServiceEmptyChamber({
  badgeLabel,
  title,
  detail,
  onRetry,
  loading
}: {
  badgeLabel: string;
  title: string;
  detail: string;
  onRetry?: () => void;
  loading?: boolean;
}) {
  return (
    <div className="obs-svc-empty-chamber relative z-[1]" title={detail}>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-400 dark:bg-zinc-600" />
          <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            {title}
          </span>
          <span className="shrink-0 rounded border border-[var(--obs-gold-border)] bg-[var(--obs-gold-soft)] px-1.5 py-0.25 font-mono text-[10px] font-medium text-[var(--obs-gold)]">
            {badgeLabel}
          </span>
        </div>
        <p className="mt-0.5 pl-4 text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate">
          {detail}
        </p>
      </div>

      {/* 单行紧凑 24 格静默刻度占位，与有服务时的 90 天条保持一致视觉节奏 */}
      <div className="hidden sm:flex h-3.5 items-stretch gap-[2px]" aria-hidden="true">
        {Array.from({ length: 28 }, (_, i) => (
          <span key={i} className="flex-1 rounded-[2px] bg-zinc-200/75 dark:bg-zinc-800/80" />
        ))}
      </div>

      <div className="flex shrink-0 items-center justify-end">
        {onRetry ? (
          <button
            type="button"
            disabled={loading}
            onClick={onRetry}
            className="rounded-lg border border-[var(--obs-gold-border)] bg-[var(--obs-gold-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--obs-gold)] hover:bg-[var(--obs-gold-glow)] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? "检测中…" : "重新检测"}
          </button>
        ) : (
          <span className="font-mono text-xs text-zinc-400 dark:text-zinc-500">--.--%</span>
        )}
      </div>
    </div>
  );
}

/** 完整观测台外壳（用于空数据 / 暂不可访问 / 错误态，确保页头 + 流光 + 状态徽章 + 90 天图例 + 事件栏一应俱全） */
function ServiceStandaloneShell({
  badgeLabel,
  badgeClass,
  headline,
  subtitle,
  emptyTitle,
  emptyDetail,
  onRetry,
  loading
}: {
  badgeLabel: string;
  badgeClass: string;
  headline: string;
  subtitle: string;
  emptyTitle: string;
  emptyDetail: string;
  onRetry?: () => void;
  loading?: boolean;
}) {
  return (
    <div className="w-full space-y-4">
      <section className="obs-svc-board obs-panel ds-surface relative rounded-2xl border">
        <div className="obs-sheen-clip" aria-hidden="true">
          <span className="obs-sheen-line" />
        </div>

        <div className="obs-svc-board-head relative z-[1]">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="font-mono text-[10.5px] font-medium tracking-[0.18em] uppercase text-[var(--obs-gold)]">
              SERVICE STATUS · AVAILABILITY
            </div>
            <div className="flex items-center gap-2.5">
              <span className="obs-svc-orb is-idle" aria-hidden="true" />
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                {headline}
              </h1>
              <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${badgeClass}`}>
                {badgeLabel}
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
          </div>

          <div className="shrink-0 text-left sm:text-right">
            <div className="font-mono text-2xl sm:text-[28px] font-semibold tracking-tight leading-none text-zinc-400 dark:text-zinc-500 tabular-nums">
              --.--%
            </div>
            <div className="mt-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
              过去 90 天可用率
            </div>
          </div>
        </div>

        <ServiceEmptyChamber
          badgeLabel={badgeLabel}
          title={emptyTitle}
          detail={emptyDetail}
          onRetry={onRetry}
          loading={loading}
        />

        <div className="obs-svc-board-foot relative z-[1]">
          <ServiceLegend />
          <div className="hidden sm:flex items-center justify-between font-mono text-[11px] text-zinc-500 dark:text-zinc-500">
            <span>90 天前</span>
            <span>今天</span>
          </div>
          <span className="hidden sm:block" />
        </div>
      </section>

      <section className="obs-panel ds-surface relative rounded-2xl border p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            最近事件
          </h2>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            过去 30 天持续 5 分钟以上的故障
          </span>
        </div>
        <p className="py-5 text-center text-xs text-zinc-500 dark:text-zinc-400">
          过去 30 天没有持续 5 分钟以上的故障
        </p>
      </section>
    </div>
  );
}

export function ServiceStatusPage({ serviceKey }: { serviceKey?: string }) {
  const ds = getSdk();
  const fm = ds.format;
  const ovRes = useResource(ds.serviceStatus.overview);

  // SPA 从其他页面首次跳到服务状态页时，若尚未拉取则立刻触发一次去重拉取
  const initFetchedRef = useRef(false);
  useEffect(() => {
    if (serviceKey) return;
    if (ovRes.availability !== "ok") return;
    if (ovRes.data || ovRes.phase === "ready") {
      initFetchedRef.current = true;
      return;
    }
    if (initFetchedRef.current) return;
    initFetchedRef.current = true;
    void ovRes.refresh();
  }, [serviceKey, ovRes.availability, ovRes.data, ovRes.phase, ovRes.refresh]);

  if (serviceKey) return <ServiceDetailView key={serviceKey} serviceKey={serviceKey} />;

  if (ovRes.availability !== "ok") {
    const unavailableTitle = fm.availability(ovRes.availability, ovRes.error?.code).text;
    return (
      <ServiceStandaloneShell
        badgeLabel="暂未开放"
        badgeClass="border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300"
        headline="服务状态监测"
        subtitle={unavailableTitle}
        emptyTitle={unavailableTitle}
        emptyDetail="公开服务状态页当前未开启或访客无权查看；若您是站长，可在管理后台开启服务状态公开展示。"
      />
    );
  }
  if (ovRes.error && !ovRes.data) {
    return (
      <ServiceStandaloneShell
        badgeLabel="读取异常"
        badgeClass="border-rose-500/35 bg-rose-500/12 text-rose-800 dark:text-rose-300"
        headline="服务状态加载失败"
        subtitle={fm.error(ovRes.error).text}
        emptyTitle="暂时无法连接服务状态数据源"
        emptyDetail={`错误详情：${fm.error(ovRes.error).text}。点击右侧按钮可重新拉取最新探测快照。`}
        onRetry={() => void ovRes.refresh()}
        loading={ovRes.phase === "loading"}
      />
    );
  }
  if (!ovRes.data) {
    if (ovRes.phase === "ready") {
      return (
        <ServiceStandaloneShell
          badgeLabel="待配置"
          badgeClass="border-zinc-400/30 dark:border-zinc-700 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300"
          headline="服务状态监测"
          subtitle="当前站点尚未配置公开服务监测项"
          emptyTitle="暂无公开服务状态数据"
          emptyDetail="管理员在 DStatus 后台添加 HTTP / TCP 等公开服务监测后，此处将自动展示每项服务的实时状态徽章、90 天健康时间条与单服务响应耗时详情。"
          onRetry={() => void ovRes.refresh()}
        />
      );
    }
    return (
      <div
        className="w-full space-y-5"
        aria-busy="true"
        aria-label="正在加载服务状态"
      >
        <section className="obs-svc-board obs-panel ds-surface relative rounded-2xl border">
          <div className="obs-sheen-clip" aria-hidden="true">
            <span className="obs-sheen-line" />
          </div>
          <div className="obs-svc-board-head relative z-[1]">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="obs-eyebrow-bar">
                <span className="obs-eyebrow-num">03</span>
                <span>SERVICE STATUS</span>
                <span className="obs-eyebrow-rule" aria-hidden="true" />
                <span>SYNCING</span>
              </div>
              <span className="obs-skeleton block h-6 w-48 rounded" />
              <span className="obs-skeleton block h-3.5 w-64 rounded" />
            </div>
            <div className="space-y-2">
              <span className="obs-skeleton block h-3 w-24 rounded" />
              <span className="obs-skeleton block h-8 w-28 rounded" />
            </div>
          </div>
          <div className="relative z-[1] space-y-3 py-3">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="grid grid-cols-[minmax(140px,210px)_1fr_88px] items-center gap-4 py-2">
                <span className="obs-skeleton h-5 w-36 rounded" />
                <span className="obs-skeleton h-6 w-full rounded" />
                <span className="obs-skeleton h-5 w-16 justify-self-end rounded" />
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const ov = ovRes.data;
  const tone = serviceStateTone(ov.state);
  const showStaleNotice = ovRes.freshness === "stale" || Boolean(ovRes.error);
  const operationalCount = ov.services.filter((s) => s.state === "operational").length;
  const hasServices = ov.services.length > 0;

  return (
    <div className="w-full space-y-5">
      {showStaleNotice && (
        <StaleInlineNotice
          message={
            ovRes.error
              ? `状态刷新失败（${fm.error(ovRes.error).text}），当前展示最近一次成功结果。`
              : "当前展示为缓存数据，可能尚未同步最新探测状态。"
          }
          loading={ovRes.phase === "loading"}
          onRetry={() => void ovRes.refresh()}
        />
      )}

      {/* 一体化观测台服务主看板（严格对齐 Colex 截图 3：SERVICE STATUS · AVAILABILITY + 发光绿点标题 + 右侧薄荷 100.00% + 三列服务行 + 对齐底栏） */}
      <section className={`obs-svc-board obs-panel ds-surface relative rounded-2xl border ${tone.banner}`}>
        <div className="obs-sheen-clip" aria-hidden="true">
          <span className="obs-sheen-line" />
        </div>

        {/* 看板头部 */}
        <div className="obs-svc-board-head relative z-[1]">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="font-mono text-[10.5px] font-medium tracking-[0.18em] uppercase text-[var(--obs-gold)]">
              SERVICE STATUS · AVAILABILITY
            </div>
            <div className="flex items-center gap-2.5">
              <span
                className={`obs-svc-orb ${
                  !hasServices
                    ? "is-idle"
                    : ov.state === "outage"
                      ? "is-down"
                      : ov.state === "degraded"
                        ? "is-degraded"
                        : "is-ok"
                }`}
                aria-hidden="true"
              />
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                {fm.serviceOverall(ov, "title").text}
              </h1>
              {hasServices && ov.state !== "operational" && (
                <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${tone.badge}`}>
                  {tone.label}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {ov.services.length} 项公开服务 · {fm.serviceOverall(ov, "message").text}
              {ov.intervalSec ? ` · 每 ${fm.duration(ov.intervalSec).text} 检查一次` : ""}
            </p>
          </div>

          <div className="shrink-0 text-left sm:text-right">
            <div
              className={`font-mono text-2xl sm:text-[28px] font-semibold tracking-tight leading-none tabular-nums ${
                ov.state === "outage"
                  ? "text-[var(--obs-red)]"
                  : ov.state === "degraded"
                    ? "text-[var(--obs-gold)]"
                    : "text-[var(--obs-mint)]"
              }`}
            >
              {ov.coverageState === "no-data" ? (
                <span className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
                  暂无观测样本
                </span>
              ) : ov.representative ? (
                <NumCell value={fm.percent(ov.availabilityPct, 2)} align="left" />
              ) : (
                <span className="text-sm font-medium text-[var(--obs-gold)]">
                  数据累积中 ({fm.percent(ov.coveragePct, 0).text})
                </span>
              )}
            </div>
            <div className="mt-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              过去 90 天可用率
              {ov.services.length > 0 ? ` · ${operationalCount}/${ov.services.length} 正常` : ""}
            </div>
          </div>
        </div>

        {/* 进行中的当前故障横幅 */}
        {ov.currentIncident && (() => {
          const isDegradedIncident = ov.currentIncident.kind === "degraded";
          return (
            <a
              href={ds.router.href("service-status", { key: ov.currentIncident.serviceKey })}
              className={`relative z-[1] my-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs transition-colors ${
                isDegradedIncident
                  ? "border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200 hover:bg-amber-500/15"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200 hover:bg-rose-500/15"
              }`}
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    isDegradedIncident ? "bg-[var(--obs-gold)]" : "bg-[var(--obs-red)]"
                  }`}
                />
                <span className="font-semibold">
                  {fm.serviceIncident(ov.currentIncident, "title").text}
                </span>
                <span className="opacity-85">
                  {fm.serviceIncident(ov.currentIncident, "message").text}
                </span>
                <span className="font-mono text-[11px] opacity-75">
                  · {fm.serviceIncident(ov.currentIncident, "span").text}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[11px]">查看详情 →</span>
            </a>
          );
        })()}

        {/* 三列对齐服务行列表（空数据时展示完整观测台空态腔室 + 90 天校准条） */}
        {ov.services.length === 0 ? (
          <ServiceEmptyChamber
            badgeLabel="待接入监测"
            title="尚未公开任何监测服务"
            detail="站点已启用服务状态页，但目前尚未配置公开展示的服务监测项。在管理后台添加并公开服务后，此处将自动呈现实时状态、90 天健康刻度条与单服务响应耗时曲线。"
            onRetry={() => void ovRes.refresh()}
            loading={ovRes.phase === "loading"}
          />
        ) : (
          <div className="obs-svc-rows relative z-[1]" aria-label="公开服务列表">
            {ov.services.map((svc) => {
              const st = serviceStateTone(svc.state);
              const isOperational = svc.state === "operational";
              const lowCoverage =
                svc.coveragePct !== null && svc.coveragePct !== undefined && svc.coveragePct < 80;
              return (
                <div key={svc.key} className="obs-svc-row group">
                  <div className="obs-svc-row-info min-w-0">
                    <a
                      href={ds.router.href("service-status", { key: svc.key })}
                      className="obs-svc-row-link"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            svc.state === "outage"
                              ? "bg-[var(--obs-red)]"
                              : svc.state === "degraded"
                                ? "bg-[var(--obs-gold)]"
                                : "bg-[var(--obs-mint)]"
                          }`}
                        />
                        <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50 group-hover:text-[var(--obs-gold)] transition-colors">
                          {svc.name}
                        </span>
                        {!isOperational && (
                          <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${st.badge}`}>
                            {fm.serviceStatus(svc, "label").text || st.label}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 pl-4 text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate">
                        {!isOperational
                          ? fm.serviceStatus(svc, "message").text
                          : svc.description || "服务可用性监控"}
                      </p>
                    </a>
                  </div>

                  <div className="obs-svc-row-strip min-w-0">
                    <HealthHistoryStrip
                      buckets={svc.history}
                      startLabel="90 天前"
                      endLabel="今天"
                      focusable={false}
                      showAxis={false}
                    />
                  </div>

                  <div className="obs-svc-row-pct">
                    <div className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50 tabular-nums">
                      {lowCoverage ? (
                        <span title="样本覆盖率不足 80%" className="text-zinc-400 dark:text-zinc-500">
                          --
                        </span>
                      ) : (
                        <NumCell value={fm.percent(svc.availabilityPct, 2)} />
                      )}
                    </div>
                    <span aria-hidden="true" className="obs-svc-chev font-mono text-xs text-zinc-400">
                      ›
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 看板底栏：严格对齐原版截图 3（左：正常/波动/故障/无数据图例，中：90 天前 — 今天） */}
        <div className="obs-svc-board-foot relative z-[1]">
          <ServiceLegend />
          <div className="hidden sm:flex items-center justify-between font-mono text-[11px] text-zinc-500 dark:text-zinc-500">
            <span>90 天前</span>
            <span>今天</span>
          </div>
          <span className="hidden sm:block" />
        </div>
      </section>

      {/* 近 30 天事件记录（严格对齐 Colex 截图 3：左最近事件 / 右副标 / 紧凑居中平静空态） */}
      <section className="obs-panel ds-surface relative rounded-2xl border p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            最近事件
          </h2>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            过去 30 天持续 5 分钟以上的故障
            {ov.recentIncidentTotal > ov.recentIncidents.length
              ? ` · 共 ${ov.recentIncidentTotal} 条`
              : ""}
          </span>
        </div>
        {ov.recentIncidents.length === 0 ? (
          <p className="py-5 text-center text-xs text-zinc-500 dark:text-zinc-400">
            过去 30 天没有持续 5 分钟以上的故障
          </p>
        ) : (
          <div className="mt-3 divide-y divide-zinc-200/60 dark:divide-zinc-800/80">
            {ov.recentIncidents.map((inc, i) => (
              <a
                key={`${inc.serviceKey}-${inc.startedAt}-${i}`}
                href={ds.router.href("service-status", {
                  key: inc.serviceKey,
                  query: { range: "90d" }
                })}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs hover:bg-[var(--obs-gold-soft)] rounded-md px-2 -mx-2 transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${incidentDotColor(inc)}`} />
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    {fm.serviceIncident(inc, "title").text}
                  </span>
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {fm.serviceIncident(inc, "message").text}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-zinc-400">
                  {fm.serviceIncident(inc, "span").text}
                </span>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
