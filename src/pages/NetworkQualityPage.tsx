import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type {
  NetworkQualityQuery,
  NetworkQualityRange,
  NetworkReadMode
} from "../dstatus-theme";
import {
  getSdk,
  NumCell,
  RegionIcon,
  ResourceBanner,
  useConfig,
  useOptionalResource,
  useResource,
  useStore
} from "../sdk";
import {
  latencyTextClass,
  lossTextClass,
  NQ_RANGES,
  NqCompareModal,
  NqHealthBar,
  NqNodeDrawer,
  NqTargetModal
} from "../components/NqDialogs";

/**
 * 网络质量看板（商业级零顶歪架构）：
 * - 极简开放式顶栏（不堆砌冗余全网大柱条或无用播放键；历史回看直接内化在每行 24 段走势条，悬停全表联动、点击锁定）
 * - 单行无框控制条（对比按钮常驻定宽零顶歪；`/` 快捷键直达搜索）
 * - 主矩阵表：24 段走势与多线路微点以克制绿/琥珀/玫红/淡灰一眼区分线路健康度；健康延迟中性色、丢包/无响应一眼跳出；锁死双行等高；手机端自动切无截断卡片
 * - 多节点对比 / 单线路排名 / 节点抽屉全部走浮层或侧滑抽屉，绝不把主表向下顶砸
 */
export function NetworkQualityPage() {
  const ds = getSdk();
  const fm = ds.format;
  const cfg = useConfig();
  const route = useStore(ds.router.route);
  const rangesVal = useStore(ds.networkQuality.ranges);
  const pref = useStore(ds.preferences.networkQuality);

  const [range, setRange] = useState<NetworkQualityRange>(() =>
    rangesVal.available.includes("24h") ? "24h" : (rangesVal.available[0] ?? "24h")
  );
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "online" | "offline">(
    cfg.networkQuality.defaultNodeScope === "online" ? "online" : "all"
  );
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [targetGroup, setTargetGroup] = useState("");
  const [sortBy, setSortBy] = useState<NonNullable<NetworkQualityQuery["sort"]>["by"]>("score");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [colSort, setColSort] = useState<{ colId: string; dir: "asc" | "desc" } | null>(null);
  const [peakMode, setPeakMode] = useState(false);
  const [slotIndex, setSlotIndex] = useState<number | null>(null);
  const [slotEndAt, setSlotEndAt] = useState<number | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);

  const [drawerSid, setDrawerSid] = useState<string | null>(route.params.sid ?? null);
  const [compareSids, setCompareSids] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const lastRouteSidRef = useRef<string | undefined>(route.params.sid);
  const widenedSidRef = useRef<string | null>(null);

  // `/` 快捷键直达搜索
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // 响应路由 `?sid=` 变更
  useEffect(() => {
    if (route.params.sid && route.params.sid !== lastRouteSidRef.current) {
      lastRouteSidRef.current = route.params.sid;
      setDrawerSid(route.params.sid);
    }
  }, [route.params.sid]);

  const mode: NetworkReadMode = useMemo(() => {
    if (slotIndex !== null && slotEndAt !== null) {
      return { kind: "slot", index: slotIndex, endAt: slotEndAt };
    }
    if (peakMode) return { kind: "peak" };
    return { kind: "all" };
  }, [slotIndex, slotEndAt, peakMode]);

  const queryObj: NetworkQualityQuery = useMemo(
    () => ({
      search: search.trim() || undefined,
      status,
      issuesOnly,
      targetGroup: targetGroup || undefined,
      groupBy: pref.groupBy,
      sort: { by: sortBy, dir: sortDir },
      mode
    }),
    [search, status, issuesOnly, targetGroup, pref.groupBy, sortBy, sortDir, mode]
  );

  // 与 query() 共享同一底层 board 源（零额外请求），用于识别真实空看板与离线深链节点
  const rawBoardStore = useMemo(
    () => ds.networkQuality.board(range),
    [ds, range]
  );
  const rawBoardRes = useResource(rawBoardStore);

  const boardStore = useMemo(
    () => ds.networkQuality.query(range, queryObj),
    [ds, range, queryObj]
  );
  const boardRes = useResource(boardStore);

  // 缓存最近一次同 range 有效看板，切换筛选/晚高峰/回看时零白屏闪烁
  const lastGoodBoardRef = useRef<typeof boardRes.data>(null);
  if (boardRes.data) {
    lastGoodBoardRef.current = boardRes.data;
  }

  // SPA 从首页首次跳转过来时，若看板冷启动尚未落盘，立刻触发一次去重拉取（SDK 同键并发去重，杜绝干等 15 秒轮询）
  const refreshedRangeRef = useRef<string | null>(null);
  useEffect(() => {
    if (boardRes.availability !== "ok") return;
    if (boardRes.data || boardRes.phase === "ready") {
      refreshedRangeRef.current = range;
      return;
    }
    if (refreshedRangeRef.current === range) return;
    refreshedRangeRef.current = range;
    void boardStore.refresh();
  }, [range, boardStore, boardRes.availability, boardRes.data, boardRes.phase]);

  // 支持 `?sid=` 深链直达离线节点：当默认范围为 online 且目标节点被过滤时自动放宽一次至 all
  useEffect(() => {
    const deepSid = route.params.sid;
    if (!deepSid || !boardRes.data) return;
    if (status !== "all" && widenedSidRef.current !== deepSid) {
      const inFiltered = boardRes.data.nodes.some((n) => n.sid === deepSid);
      if (!inFiltered) {
        const existsInRaw = rawBoardRes.data?.nodes.some((n) => n.sid === deepSid);
        if (existsInRaw !== false) {
          widenedSidRef.current = deepSid;
          setStatus("all");
        }
      }
    }
  }, [route.params.sid, boardRes.data, rawBoardRes.data, status]);

  const compareStore = useMemo(
    () =>
      compareOpen && compareSids.length >= 2 && boardRes.data
        ? ds.networkQuality.compare(compareSids, range, boardRes.data.endAt)
        : null,
    [ds, compareOpen, compareSids, range, boardRes.data?.endAt]
  );
  const compareRes = useOptionalResource(compareStore);

  const targetStore = useMemo(
    () =>
      focusTargetId && boardRes.data
        ? ds.networkQuality.target(focusTargetId, range, boardRes.data.endAt)
        : null,
    [ds, focusTargetId, range, boardRes.data?.endAt]
  );
  const targetRes = useOptionalResource(targetStore);

  // 列头排序（点击某运营商或某线路列按该列综合表现重排，再点切方向）
  const displayedNodes = useMemo(() => {
    const list = boardRes.data?.nodes ?? [];
    if (!colSort || !boardRes.data) return list;
    const readingsMap = boardRes.data.columnReadings;
    return [...list].sort((a, b) => {
      const ra = readingsMap[a.sid]?.[colSort.colId];
      const rb = readingsMap[b.sid]?.[colSort.colId];
      const score = (r: typeof ra) => {
        if (!r || r.state === "no-data") return 1e9;
        if (r.state === "unresponsive") return 5e8;
        return (r.lossPct ?? 0) * 1000 + (r.latencyMs ?? 9999);
      };
      const diff = score(ra) - score(rb);
      return colSort.dir === "asc" ? diff : -diff;
    });
  }, [boardRes.data, colSort]);

  const boardNodesBySid = useMemo(() => {
    const map = new Map((rawBoardRes.data?.nodes ?? []).map((n) => [n.sid, n]));
    for (const n of boardRes.data?.nodes ?? []) {
      map.set(n.sid, n);
    }
    return map;
  }, [rawBoardRes.data?.nodes, boardRes.data?.nodes]);

  const effectiveBoard =
    boardRes.data ??
    (lastGoodBoardRef.current && lastGoodBoardRef.current.range === range
      ? lastGoodBoardRef.current
      : null);

  // 必须在所有提前 return 之前调用，杜绝首页 SPA 首次跳转网络质量页时触发 React Error #310 崩溃白屏
  const fleetBuckets = useMemo(() => {
    const trend = effectiveBoard?.fleetTrend;
    if (trend && trend.length > 0) {
      return trend.map((ft) => {
        const state: "no-data" | "ok" | "latency-spike" | "loss-warning" | "loss-critical" =
          ft.state === "no-data" || ft.onlineCount === 0
            ? "no-data"
            : ft.severity === "critical"
              ? "loss-critical"
              : ft.severity === "warn"
                ? "latency-spike"
                : ft.severity === "ok"
                  ? "ok"
                  : ft.state;
        const okCount = Math.max(0, ft.onlineCount - ft.lossCount - ft.spikeCount);
        return {
          startAt: ft.startAt,
          endAt: ft.endAt,
          state,
          badCount: ft.lossCount,
          warnCount: ft.spikeCount,
          okCount
        };
      });
    }
    const nodes = effectiveBoard?.nodes;
    const refBuckets = nodes?.[0]?.health;
    if (!nodes || !refBuckets || refBuckets.length === 0) return [];
    return refBuckets.map((b, idx) => {
      let badCount = 0;
      let warnCount = 0;
      let okCount = 0;
      for (const n of nodes) {
        const st = n.health[idx]?.state ?? "no-data";
        if (st === "loss-critical" || st === "loss-warning") badCount++;
        else if (st === "latency-spike") warnCount++;
        else if (st === "ok") okCount++;
      }
      const totalActive = badCount + warnCount + okCount;
      const badRatio = totalActive > 0 ? badCount / totalActive : 0;
      const state: "no-data" | "ok" | "latency-spike" | "loss-warning" | "loss-critical" =
        totalActive === 0
          ? "no-data"
          : badRatio >= 0.35
            ? "loss-critical"
            : badCount > 0 || warnCount > 0
              ? "latency-spike"
              : "ok";
      return {
        startAt: b.startAt,
        endAt: b.endAt,
        state,
        badCount,
        warnCount,
        okCount
      };
    });
  }, [effectiveBoard?.fleetTrend, effectiveBoard?.nodes]);

  if (boardRes.availability !== "ok" && !boardRes.data) {
    const fallbackRange = rangesVal.available.includes("24h")
      ? "24h"
      : (rangesVal.available[0] ?? null);
    const canRecoverRange = !peakMode && slotIndex === null && fallbackRange !== null && range !== fallbackRange;
    const recovery = peakMode
      ? {
          detail: "当前时间范围或历史样本暂不支持晚高峰切分。",
          actionLabel: "关闭晚高峰",
          onRetry: () => setPeakMode(false)
        }
      : slotIndex !== null
        ? {
            detail: "所选回看时段暂不可用。",
            actionLabel: "回到全时段",
            onRetry: () => {
              setSlotIndex(null);
              setSlotEndAt(null);
            }
          }
        : canRecoverRange && fallbackRange
          ? {
              detail: "所选时间范围超出当前可用权限。",
              actionLabel: `切换至${fm.networkRange(fallbackRange).text}`,
              onRetry: () => setRange(fallbackRange)
            }
          : {
              detail: "当前站点未开启网络质量看板或当前身份无权访问。",
              actionLabel: undefined,
              onRetry: undefined
            };
    return (
      <ResourceBanner
        title={fm.availability(boardRes.availability, boardRes.error?.code).text}
        detail={recovery.detail}
        actionLabel={recovery.actionLabel}
        onRetry={recovery.onRetry}
      />
    );
  }
  if (boardRes.error && !boardRes.data) {
    return (
      <ResourceBanner
        title="网络质量看板加载失败"
        detail={fm.error(boardRes.error).text}
        onRetry={() => void boardRes.refresh()}
      />
    );
  }
  if (!effectiveBoard) {
    if (boardRes.phase === "ready") {
      return (
        <div className="space-y-4">
          <section className="obs-page-head ds-surface relative rounded-xl border p-4 sm:p-5">
            <div className="obs-sheen-clip" aria-hidden="true">
              <span className="obs-sheen-line" />
            </div>
            <div className="relative z-[1] space-y-1.5">
              <div className="obs-eyebrow-bar">
                <span className="obs-eyebrow-num">02</span>
                <span>NETWORK QUALITY</span>
                <span className="obs-eyebrow-rule" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                网络质量看板
              </h1>
            </div>
          </section>
          <ResourceBanner
            title="暂无网络质量监测数据"
            detail="当前站点尚未配置网络质量监测节点或线路。"
            onRetry={() => void boardRes.refresh()}
          />
        </div>
      );
    }
    return (
      <div className="space-y-4" aria-busy="true" aria-label="正在加载网络质量看板">
        <section className="obs-page-head obs-nq-head ds-surface relative rounded-xl border p-4 sm:p-5">
          <div className="obs-sheen-clip" aria-hidden="true">
            <span className="obs-sheen-line" />
          </div>
          <div className="obs-nq-head-row relative z-[1] flex flex-wrap items-center justify-between gap-3">
            <div className="obs-nq-head-title min-w-0 flex-1 space-y-2">
              <div className="obs-eyebrow-bar">
                <span className="obs-eyebrow-num">02</span>
                <span>NETWORK QUALITY</span>
                <span className="obs-eyebrow-rule" aria-hidden="true" />
                <span>SYNCING</span>
              </div>
              <div className="flex items-center gap-3">
                <h1 className="obs-nq-title text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  网络质量
                </h1>
                <span className="obs-skeleton inline-block h-4 w-40 rounded" />
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="obs-skeleton inline-block h-7 w-44 rounded-lg" />
            </div>
          </div>
          <div className="relative z-[1] mt-3.5 border-t border-zinc-200/60 dark:border-zinc-800/75 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="obs-skeleton inline-block h-3 w-36 rounded" />
              <span className="obs-skeleton inline-block h-3 w-24 rounded" />
            </div>
            <div className="flex h-3 gap-[3px]">
              {Array.from({ length: 24 }, (_, idx) => (
                <span key={idx} className="obs-skeleton flex-1 rounded-[2px]" />
              ))}
            </div>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="obs-skeleton inline-block h-8 w-44 rounded-lg" />
            <span className="obs-skeleton inline-block h-8 w-24 rounded-lg" />
            <span className="obs-skeleton inline-block h-8 w-20 rounded-lg" />
          </div>
          <span className="obs-skeleton inline-block h-8 w-28 rounded-lg" />
        </div>

        <div className="obs-panel obs-nq-matrix ds-surface relative rounded-xl border p-4 space-y-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="obs-nq-skel-row grid grid-cols-[minmax(120px,1.2fr)_96px_repeat(4,minmax(0,1fr))] items-center gap-3 py-1">
              <span className="obs-skeleton h-5 w-32 rounded" />
              <span className="obs-skeleton h-3 w-20 rounded" />
              <span className="obs-skeleton h-4 w-14 rounded" />
              <span className="obs-skeleton h-4 w-14 rounded" />
              <span className="obs-skeleton h-4 w-14 rounded" />
              <span className="obs-skeleton h-4 w-14 rounded" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const board = effectiveBoard;
  const unfilteredTotal = rawBoardRes.data?.nodes.length ?? board.summary.total;
  const hasActiveFilters = Boolean(
    search.trim() ||
      issuesOnly ||
      Boolean(targetGroup) ||
      (status !== "all" && unfilteredTotal > 0)
  );
  const targetGroups = Array.from(
    new Set(board.targets.map((t) => t.group).filter((g): g is string => Boolean(g)))
  );
  const drawerIdx = drawerSid ? displayedNodes.findIndex((n) => n.sid === drawerSid) : -1;
  const drawerNode = drawerIdx >= 0 ? displayedNodes[drawerIdx] : drawerSid ? boardNodesBySid.get(drawerSid) ?? null : null;
  const focusTargetMeta = focusTargetId
    ? (board.targets.find((t) => t.id === focusTargetId) ??
      rawBoardRes.data?.targets.find((t) => t.id === focusTargetId) ??
      null)
    : null;

  const handleOpenRowKeyDown = (e: ReactKeyboardEvent, sid: string) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setDrawerSid(sid);
    }
  };

  const toggleCompareSid = (sid: string) => {
    setCompareSids((prev) =>
      prev.includes(sid)
        ? prev.filter((x) => x !== sid)
        : prev.length < 6
          ? [...prev, sid]
          : prev
    );
  };

  const enterSlot = (idx: number) => {
    if (slotIndex === idx) {
      exitSlot();
      return;
    }
    setPeakMode(false);
    setSlotEndAt(board.endAt);
    setSlotIndex(idx);
  };

  const exitSlot = () => {
    setSlotIndex(null);
    setSlotEndAt(null);
  };

  const changeRange = (r: NetworkQualityRange) => {
    exitSlot();
    if (r === "30d") setPeakMode(false);
    setRange(r);
  };

  const togglePeak = () => {
    exitSlot();
    setPeakMode((x) => !x);
  };

  const activeSlot = hoveredSlot ?? slotIndex;
  const refBuckets = board.fleetTrend.length > 0 ? board.fleetTrend : (board.nodes[0]?.health ?? []);
  const activeSeg = activeSlot !== null ? refBuckets[activeSlot] ?? null : null;
  const peakHours = board.peak.hours;
  const modeLabel =
    slotIndex !== null && board.fleetTrend[slotIndex]
      ? `回看 ${fm.dateTimeRange(board.fleetTrend[slotIndex].startAt, board.fleetTrend[slotIndex].endAt).text}`
      : peakMode
        ? `${fm.networkRange(range).text} · 晚高峰 (${peakHours[0]}–${peakHours[1]}h)`
        : `${fm.networkRange(range).text}全时段`;

  const toggleColumnSort = (colId: string) => {
    setColSort((prev) => {
      if (prev && prev.colId === colId) {
        return prev.dir === "asc" ? { colId, dir: "desc" } : null;
      }
      return { colId, dir: "asc" };
    });
  };

  const headerSummary = rawBoardRes.data?.summary ?? board.summary;
  const OVERSEAS_RE = /海外|国际|overseas|global/i;
  const showSyntheticOverseas =
    pref.groupBy === "isp" && !board.columns.some((c) => OVERSEAS_RE.test(c.name));
  const findOverseasReading = (node: (typeof displayedNodes)[number]) =>
    node.summary.isps.find((x) => OVERSEAS_RE.test(x.isp))?.reading ?? null;
  const toggleSummarySort = (metric: "latency" | "jitter") => {
    setColSort(null);
    if (sortBy === metric) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(metric);
      setSortDir("asc");
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部大圆角观测台面板（对齐 Colex 截图 2：NETWORK TELEMETRY · LATENCY MATRIX + 独立范围药丸 + 全网 24 段健康走势） */}
      <section className="obs-page-head obs-nq-head ds-surface relative rounded-2xl border p-5 sm:p-6">
        <div className="obs-sheen-clip" aria-hidden="true">
          <span className="obs-sheen-line" />
        </div>

        <div className="obs-nq-head-row relative z-[1] flex flex-wrap items-center justify-between gap-4">
          <div className="obs-nq-head-title min-w-0 flex-1 space-y-1.5">
            <div className="obs-nq-eyebrow font-mono text-[10.5px] font-medium tracking-[0.18em] uppercase text-[var(--obs-gold)]">
              NETWORK TELEMETRY · LATENCY MATRIX
            </div>

            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--obs-gold-border)] bg-[var(--obs-gold-soft)] text-[var(--obs-gold)]" aria-hidden="true">
                <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="7" y="2.5" width="4" height="3.5" rx="0.8" />
                  <rect x="2" y="12" width="4" height="3.5" rx="0.8" />
                  <rect x="7" y="12" width="4" height="3.5" rx="0.8" />
                  <rect x="12" y="12" width="4" height="3.5" rx="0.8" />
                  <path d="M9 6v3M4 12V9h10v3" />
                </svg>
              </span>
              <h1 className="obs-nq-title text-xl sm:text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                网络质量延迟矩阵
              </h1>
            </div>
          </div>

          {/* 右侧独立时间范围药丸（1h / 6h / 24h金 / 7d / 30d） */}
          <div className="obs-nq-ranges flex flex-wrap items-center gap-1.5" role="group" aria-label="统计时间范围">
            {NQ_RANGES.map((r) => {
              const denied = rangesVal.denied.find((d) => d.range === r);
              const active = range === r;
              return (
                <button
                  key={r}
                  type="button"
                  disabled={Boolean(denied)}
                  title={denied ? fm.availability(denied.availability, denied.reason).text : undefined}
                  onClick={() => changeRange(r)}
                  className={`obs-nq-range-btn h-8 min-w-[44px] rounded-lg border px-2.5 font-mono text-xs font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    active
                      ? "obs-pill--active"
                      : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-500 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  {r}
                </button>
              );
            })}
          </div>
        </div>

        {/* 全网 24 段健康走势分段条（薄荷/琥珀/珊瑚 + 时间戳 + 右侧统计 + 点击回看提示） */}
        {fleetBuckets.length > 0 && (
          <div className="relative z-[1] mt-4 border-t border-zinc-200/60 dark:border-zinc-800/75 pt-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">
                全网 {fleetBuckets.length} 段健康走势
              </span>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11.5px] tabular-nums">
                <span>
                  在线{" "}
                  <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {headerSummary.online}/{headerSummary.total}
                  </strong>
                </span>
                <span aria-hidden="true" className="opacity-40">·</span>
                <span>适用线路 {headerSummary.lineCount}</span>
                <span aria-hidden="true" className="opacity-40">·</span>
                <button
                  type="button"
                  onClick={() => setIssuesOnly((x) => !x)}
                  className={`cursor-pointer transition-colors ${
                    headerSummary.issueLineCount > 0
                      ? "text-[var(--obs-gold)] hover:underline"
                      : "text-zinc-500 dark:text-zinc-400"
                  }`}
                >
                  异常 {headerSummary.issueLineCount}
                </button>
              </div>
            </div>

            <div
              className="flex h-3 w-full items-stretch gap-1"
              onMouseLeave={() => setHoveredSlot(null)}
            >
              {fleetBuckets.map((fb, idx) => {
                const isCur = activeSlot === idx;
                const cls =
                  fb.state === "loss-critical" || fb.state === "loss-warning"
                    ? "bg-[var(--obs-red)]"
                    : fb.state === "latency-spike"
                      ? "bg-[var(--obs-gold)]"
                      : fb.state === "ok"
                        ? "bg-[var(--obs-mint)]"
                        : "bg-zinc-200/70 dark:bg-zinc-800/80";
                const rangeText = fm.dateTimeRange(fb.startAt, fb.endAt).text;
                return (
                  <button
                    key={fb.startAt || idx}
                    type="button"
                    onMouseEnter={() => setHoveredSlot(idx)}
                    onClick={() => enterSlot(idx)}
                    aria-label={rangeText}
                    title={`${rangeText} · 正常 ${fb.okCount} / 波动 ${fb.warnCount} / 丢包 ${fb.badCount} · 点击回看快照`}
                    className={`obs-fleet-bar flex-1 rounded-[3px] cursor-pointer ${cls} ${
                      isCur
                        ? "is-hovered ring-1 ring-zinc-950 dark:ring-white opacity-100"
                        : activeSlot !== null
                          ? "opacity-45"
                          : "opacity-90"
                    }`}
                  />
                );
              })}
            </div>

            <div className="obs-nq-fleet-foot flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
              <span>
                {activeSeg
                  ? fm.dateTimeRange(activeSeg.startAt, activeSeg.endAt).text
                  : fm.dateTime(fleetBuckets[0].startAt, "datetime").text}
              </span>
              <span className="inline-flex items-center gap-2">
                {slotIndex !== null ? (
                  <>
                    <span className="text-[var(--obs-gold)]">已锁定回看快照</span>
                    <button
                      type="button"
                      onClick={exitSlot}
                      className="rounded border border-[var(--obs-gold-border)] bg-[var(--obs-gold-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--obs-gold)] cursor-pointer"
                    >
                      回到最新
                    </button>
                  </>
                ) : (
                  <span>点击任意时段回看快照 · 最新</span>
                )}
              </span>
            </div>
          </div>
        )}
      </section>

      {boardRes.error && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300"
        >
          <span>
            看板刷新失败（{fm.error(boardRes.error).text}），当前展示最近一次成功结果。
          </span>
          <button
            type="button"
            disabled={boardRes.phase === "loading"}
            onClick={() => void boardRes.refresh()}
            className="shrink-0 rounded-md border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-medium hover:bg-amber-500/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            {boardRes.phase === "loading" ? "刷新中…" : "立即刷新"}
          </button>
        </div>
      )}

      {/* 筛选药丸行（单行排完不折行，对齐观测台单排工具栏：按运营商合并 / 按全部探测点展开 / 全部分组 / 仅看异常节点 / 晚高峰 / 对比 + 右侧搜索） */}
      <section aria-label="看板筛选与视图" className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5">
        <div className="ds-no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto sm:flex-nowrap">
          <button
            type="button"
            onClick={() => {
              setColSort(null);
              ds.preferences.networkQuality.set({ ...pref, groupBy: "isp" });
            }}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg border px-2 lg:px-2.5 text-[11px] lg:text-xs font-medium transition-colors cursor-pointer ${
              pref.groupBy === "isp"
                ? "obs-pill--active"
                : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            按运营商合并
          </button>

          <button
            type="button"
            onClick={() => {
              setColSort(null);
              ds.preferences.networkQuality.set({ ...pref, groupBy: "target" });
            }}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg border px-2 lg:px-2.5 text-[11px] lg:text-xs font-medium transition-colors cursor-pointer ${
              pref.groupBy === "target"
                ? "obs-pill--active"
                : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            按全部探测点展开
          </button>

          {targetGroups.length > 0 && (
            <select
              aria-label="线路分组"
              value={targetGroup}
              onChange={(e) => setTargetGroup(e.target.value)}
              className="h-7 shrink-0 rounded-lg border border-zinc-200/80 dark:border-zinc-800/90 bg-transparent px-1.5 lg:px-2 text-[11px] lg:text-xs text-zinc-700 dark:text-zinc-300 outline-none cursor-pointer"
            >
              <option value="" className="bg-white dark:bg-zinc-900">全部分组</option>
              {targetGroups.map((g) => (
                <option key={g} value={g} className="bg-white dark:bg-zinc-900">
                  {g}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setIssuesOnly((x) => !x)}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg border px-2 lg:px-2.5 text-[11px] lg:text-xs font-medium transition-colors cursor-pointer ${
              issuesOnly
                ? "obs-pill--active"
                : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            仅看异常节点
          </button>

          <button
            type="button"
            disabled={!board.peak.supported}
            title={
              board.peak.supported
                ? `仅统计北京时间 ${peakHours[0]}:00–${peakHours[1]}:00 晚高峰`
                : "当前时间范围粒度不支持晚高峰切分"
            }
            onClick={togglePeak}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg border px-2 lg:px-2.5 text-[11px] lg:text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              peakMode
                ? "obs-pill--active"
                : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-600 dark:text-zinc-400 hover:border-[var(--obs-gold-border)] hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            ☾ 晚高峰
          </button>

          <button
            type="button"
            disabled={compareSids.length < 2}
            title={
              compareSids.length < 2
                ? "在下方列表勾选 2–6 台节点进行多节点横向对比"
                : "打开多节点横向对比视图"
            }
            onClick={() => setCompareOpen(true)}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg border px-2 lg:px-2.5 text-[11px] lg:text-xs font-medium tabular-nums transition-colors ${
              compareSids.length >= 2
                ? "obs-pill--active cursor-pointer"
                : "border-zinc-200/80 dark:border-zinc-800/90 text-zinc-500 dark:text-zinc-400 opacity-70 cursor-not-allowed"
            }`}
          >
            ⇄ 对比{compareSids.length > 0 ? ` (${compareSids.length}/6)` : ""}
          </button>

          {(headerSummary.offline > 0 || status !== "all") && (
            <select
              aria-label="节点在线范围"
              value={status}
              onChange={(e) => setStatus(e.target.value as "all" | "online" | "offline")}
              className="h-7 shrink-0 rounded-lg border border-zinc-200/80 dark:border-zinc-800/90 bg-transparent px-1.5 text-[11px] lg:text-xs text-zinc-700 dark:text-zinc-300 outline-none cursor-pointer"
            >
              <option value="all" className="bg-white dark:bg-zinc-900">全部节点</option>
              <option value="online" className="bg-white dark:bg-zinc-900">仅在线</option>
              <option value="offline" className="bg-white dark:bg-zinc-900">仅离线</option>
            </select>
          )}
        </div>

        {/* 右侧：搜索节点或线路 + 紧凑视图切换（单排同齐不折行） */}
        <div className="flex w-full sm:w-auto shrink-0 items-center gap-1.5">
          <div className="relative flex-1 sm:flex-initial">
            <input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索节点或线路…"
              className="h-7 w-full sm:w-32 md:w-44 lg:w-52 rounded-lg border border-zinc-200/80 dark:border-zinc-800/90 bg-transparent px-2 pr-6 text-[11px] lg:text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-[var(--obs-gold-border)]"
            />
            {!search && (
              <kbd className="pointer-events-none hidden sm:inline-flex absolute right-1.5 top-1/2 -translate-y-1/2 h-4 min-w-4 items-center justify-center rounded border border-zinc-200 dark:border-zinc-800 px-1 font-mono text-[9.5px] text-zinc-400">
                /
              </kbd>
            )}
          </div>

          <div className="hidden sm:inline-flex h-7 items-center rounded-lg border border-zinc-200/80 dark:border-zinc-800/90 p-0.5">
            <button
              type="button"
              onClick={() => ds.preferences.networkQuality.set({ ...pref, view: "table" })}
              title="矩阵表格"
              aria-label="矩阵表格"
              className={`inline-flex h-full w-6 items-center justify-center rounded-md transition-colors cursor-pointer ${
                pref.view === "table"
                  ? "obs-pill--active"
                  : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => ds.preferences.networkQuality.set({ ...pref, view: "cards" })}
              title="卡片视图"
              aria-label="卡片视图"
              className={`inline-flex h-full w-6 items-center justify-center rounded-md transition-colors cursor-pointer ${
                pref.view === "cards"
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
          </div>
        </div>
      </section>

      {/* 右对齐图例行（对齐 Colex 截图 2：良好/正常 · 延迟偏高 · 异常或高丢包） */}
      <div className="obs-nq-legend flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-[var(--obs-mint)]" />
          良好 / 正常
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-[var(--obs-gold)]" />
          延迟偏高
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-[var(--obs-red)]" />
          异常或高丢包
        </span>
      </div>

      {/* 主看板：窄屏（<640px）自动渲染无截断卡片视图；桌面端支持矩阵表格与卡片自由切换 */}
      {displayedNodes.length === 0 ? (
        hasActiveFilters ? (
          <ResourceBanner
            title="没有符合筛选条件的节点"
            actionLabel="重置条件"
            onRetry={() => {
              setSearch("");
              setStatus("all");
              setIssuesOnly(false);
              setTargetGroup("");
              setColSort(null);
            }}
          />
        ) : (
          <ResourceBanner title="暂无网络质量监测节点" />
        )
      ) : (
        <>
          <div className={`${pref.view === "cards" ? "grid" : "grid sm:hidden"} grid-cols-[repeat(auto-fill,minmax(min(100%,380px),1fr))] gap-3`}>
            {displayedNodes.map((node) => {
              const cols = board.columnReadings[node.sid] ?? {};
              const checked = compareSids.includes(node.sid);
              const sr = node.summary.reading;
              const srUnresp = sr.state === "unresponsive";
              const overseas = showSyntheticOverseas ? findOverseasReading(node) : null;
              return (
                <article
                  key={node.sid}
                  tabIndex={0}
                  onClick={() => setDrawerSid(node.sid)}
                  onKeyDown={(e) => handleOpenRowKeyDown(e, node.sid)}
                  className="ds-surface rounded-xl border p-4 space-y-3 transition-colors hover:border-zinc-300 dark:hover:border-zinc-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 dark:focus-visible:ring-zinc-600"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <RegionIcon region={node.region} size="sm" />
                      <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        {node.name}
                      </span>
                      {!node.online && (
                        <span className="shrink-0 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                          离线
                        </span>
                      )}
                    </div>
                    {/* 固定宽度按钮（对比 / 已选），点击绝不变宽顶歪 */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCompareSid(node.sid);
                      }}
                      className={`h-6 w-[52px] shrink-0 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                        checked
                          ? "border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                          : "border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:border-zinc-300 dark:hover:border-zinc-700"
                      }`}
                    >
                      {checked ? "已选" : "对比"}
                    </button>
                  </div>

                  {/* 同步 24 段健康条 */}
                  <NqHealthBar
                    buckets={node.health}
                    activeSlot={activeSlot}
                    peakMode={peakMode}
                    peakHours={peakHours}
                    heightClass="h-3"
                    onHoverSlot={setHoveredSlot}
                    onSelectSlot={enterSlot}
                  />

                  {/* 去盒化细线网格列读数（含综合延迟 / 各运营商 / 海外 / 抖动） */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-zinc-100 dark:border-zinc-800/75 pt-2.5 sm:grid-cols-4 text-xs">
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] text-zinc-400">综合延迟</span>
                      <div className="mt-0.5 flex items-baseline gap-1 font-mono">
                        <span className={`font-medium ${latencyTextClass(sr.latencySeverity, srUnresp)}`}>
                          {srUnresp ? "无响应" : fm.latency(sr.latencyMs).text}
                        </span>
                        {!srUnresp && sr.lossPct !== null && sr.lossPct >= 0.1 && (
                          <span className={`text-[10px] ${lossTextClass(sr.lossPct)}`}>
                            {fm.loss(sr.lossPct).text}
                          </span>
                        )}
                      </div>
                    </div>
                    {board.columns.map((col) => {
                      const r = cols[col.id];
                      const isUnresp = r?.state === "unresponsive";
                      return (
                        <div key={col.id} className="min-w-0">
                          <span className="block truncate text-[10px] text-zinc-400">{col.name}</span>
                          <div className="mt-0.5 flex items-baseline gap-1 font-mono">
                            <span
                              className={`font-medium ${latencyTextClass(
                                r?.latencySeverity,
                                isUnresp
                              )}`}
                            >
                              {isUnresp ? "无响应" : fm.latency(r?.latencyMs).text}
                            </span>
                            {r && !isUnresp && r.lossPct !== null && r.lossPct > 0 && (
                              <span className={`text-[10px] ${lossTextClass(r.lossPct)}`}>
                                {fm.loss(r.lossPct).text}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {showSyntheticOverseas && (
                      <div className="min-w-0">
                        <span className="block truncate text-[10px] text-zinc-400">海外</span>
                        <div className="mt-0.5 font-mono text-zinc-400">
                          {overseas && overseas.latencyMs !== null ? fm.latency(overseas.latencyMs).text : "—"}
                        </div>
                      </div>
                    )}
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] text-zinc-400">抖动</span>
                      <div className="mt-0.5 font-mono text-zinc-600 dark:text-zinc-300">
                        {sr.jitterMs !== null ? fm.latency(sr.jitterMs).text : "—"}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {pref.view !== "cards" && (
            <div className="hidden sm:block obs-panel obs-nq-matrix ds-surface relative overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[680px] text-left text-[11px] lg:text-xs">
                <thead>
                  <tr className="border-b border-zinc-200/80 dark:border-zinc-800/90 font-mono text-[10px] lg:text-[10.5px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <th className="py-2.5 pl-3 pr-1.5 font-medium w-[132px] lg:w-[190px] xl:w-[235px]">
                      <button
                        type="button"
                        onClick={() => {
                          setColSort(null);
                          if (sortBy === "score") {
                            setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                          } else {
                            setSortBy("score");
                            setSortDir("asc");
                          }
                        }}
                        title="按综合质量排序"
                        className={`inline-flex items-center gap-0.5 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer ${
                          colSort === null && sortBy === "score" ? "text-[var(--obs-gold)]" : ""
                        }`}
                      >
                        <span>节点</span>
                        <span className="inline-block w-2 text-center text-[9.5px] opacity-80">
                          {colSort === null && sortBy === "score" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                        </span>
                      </button>
                    </th>
                    <th className="px-1.5 py-2.5 font-medium w-[96px] lg:w-[144px] xl:w-[180px] whitespace-nowrap">质量走势</th>
                    <th className="px-1.5 lg:px-2 py-2.5 font-medium whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSummarySort("latency")}
                        title="按「综合延迟」排序"
                        className={`inline-flex items-center gap-0.5 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer ${
                          colSort === null && sortBy === "latency" ? "text-[var(--obs-gold)]" : ""
                        }`}
                      >
                        <span>综合延迟</span>
                        <span className="inline-block w-2 text-center text-[9.5px] opacity-80">
                          {colSort === null && sortBy === "latency" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                        </span>
                      </button>
                    </th>
                    {board.columns.map((col) => {
                      const singleTarget = col.targetIds.length === 1 ? col.targetIds[0] : null;
                      const isSorted = colSort?.colId === col.id;
                      return (
                        <th key={col.id} className="px-1.5 lg:px-2 py-2.5 font-medium whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => toggleColumnSort(col.id)}
                              title={`按「${col.name}」排序`}
                              className={`inline-flex items-center gap-0.5 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer ${
                                isSorted ? "text-[var(--obs-gold)]" : ""
                              }`}
                            >
                              <span>{col.name}</span>
                              {isSorted && (
                                <span className="text-[9.5px] opacity-80">
                                  {colSort.dir === "asc" ? "↑" : "↓"}
                                </span>
                              )}
                            </button>
                            {singleTarget && (
                              <button
                                type="button"
                                onClick={() => setFocusTargetId(singleTarget)}
                                title={`查看「${col.name}」跨节点排名与叠加曲线`}
                                aria-label={`查看 ${col.name} 跨节点排名`}
                                className="rounded px-0.5 py-0.5 text-[9.5px] text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-[var(--obs-gold)] cursor-pointer"
                              >
                                ↗
                              </button>
                            )}
                          </div>
                        </th>
                      );
                    })}
                    {showSyntheticOverseas && (
                      <th className="px-1.5 lg:px-2 py-2.5 font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap">海外</th>
                    )}
                    <th className="px-1.5 lg:px-2 py-2.5 font-medium whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSummarySort("jitter")}
                        title="按「抖动」排序"
                        className={`inline-flex items-center gap-0.5 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer ${
                          colSort === null && sortBy === "jitter" ? "text-[var(--obs-gold)]" : ""
                        }`}
                      >
                        <span>抖动</span>
                        {colSort === null && sortBy === "jitter" && (
                          <span className="text-[9.5px] opacity-80">
                            {sortDir === "asc" ? "↑" : "↓"}
                          </span>
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 pl-0.5 pr-2 text-right font-medium w-5" aria-label="展开详情" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60 dark:divide-zinc-800/75">
                  {displayedNodes.map((node) => {
                    const cols = board.columnReadings[node.sid] ?? {};
                    const checked = compareSids.includes(node.sid);
                    const isActiveRow = drawerSid === node.sid;
                    const sr = node.summary.reading;
                    const srUnresp = sr.state === "unresponsive";
                    const srHasLoss = Boolean(!srUnresp && sr.lossPct !== null && sr.lossPct >= 0.1);
                    const overseas = showSyntheticOverseas ? findOverseasReading(node) : null;
                    const ovUnresp = overseas?.state === "unresponsive";
                    const ovHasLoss = Boolean(
                      overseas && !ovUnresp && overseas.lossPct !== null && overseas.lossPct >= 0.1
                    );
                    return (
                      <tr
                        key={node.sid}
                        tabIndex={0}
                        onClick={() => setDrawerSid(node.sid)}
                        onKeyDown={(e) => handleOpenRowKeyDown(e, node.sid)}
                        className={`obs-nq-row group cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--obs-gold-border)] ${
                          isActiveRow ? "is-open" : ""
                        } ${!node.online ? "opacity-75" : ""}`}
                      >
                        <td className="py-2 pl-3 pr-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleCompareSid(node.sid)}
                              aria-label={`选择 ${node.name} 参与对比`}
                              className="shrink-0 accent-zinc-900 dark:accent-zinc-100 cursor-pointer"
                            />
                            <RegionIcon region={node.region} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="truncate font-medium text-zinc-950 dark:text-zinc-50">
                                  {node.name}
                                </span>
                                {!node.online && (
                                  <span className="shrink-0 text-[9.5px] text-rose-500">离线</span>
                                )}
                              </div>
                              <span className="block truncate text-[9.5px] text-zinc-400">
                                {node.groups.map((g) => g.name).join(" / ") || "默认分组"}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* 同步 24 段健康条（紧凑宽适配 8 列无裁切） */}
                        <td className="px-1.5 py-2">
                          <div className="w-[88px] lg:w-36 xl:w-44">
                            <NqHealthBar
                              buckets={node.health}
                              activeSlot={activeSlot}
                              peakMode={peakMode}
                              peakHours={peakHours}
                              heightClass="h-3"
                              onHoverSlot={setHoveredSlot}
                              onSelectSlot={enterSlot}
                            />
                          </div>
                        </td>

                        {/* 综合延迟列（来自 SDK node.summary.reading） */}
                        <td className="px-1.5 lg:px-2 py-2 font-mono whitespace-nowrap">
                          <div className="leading-tight">
                            <div
                              className={`font-semibold ${latencyTextClass(
                                sr.latencySeverity,
                                srUnresp
                              )}`}
                            >
                              {srUnresp ? (
                                "无响应"
                              ) : sr.latencyMs !== null ? (
                                <NumCell value={fm.latency(sr.latencyMs)} align="left" />
                              ) : (
                                <span className="text-zinc-400">—</span>
                              )}
                            </div>
                            <div className="mt-0.5 flex h-3 items-center text-[9.5px]">
                              {srHasLoss ? (
                                <span className={lossTextClass(sr.lossPct)}>
                                  {fm.loss(sr.lossPct).text}
                                </span>
                              ) : (
                                <span className="invisible" aria-hidden="true">0%</span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 动态列：固定双行等高（无丢包时用透明占位锁高；多成员 ISP 列附微型质量状态点） */}
                        {board.columns.map((col) => {
                          const r = cols[col.id];
                          const isUnresp = r?.state === "unresponsive";
                          const hasLoss = Boolean(r && !isUnresp && r.lossPct !== null && r.lossPct >= 0.1);
                          const multiMembers = col.targetIds.length > 1;
                          return (
                            <td key={col.id} className="px-1.5 lg:px-2 py-2 font-mono whitespace-nowrap">
                              <div className="leading-tight">
                                <div
                                  className={`font-medium ${latencyTextClass(
                                    r?.latencySeverity,
                                    isUnresp
                                  )}`}
                                >
                                  {isUnresp ? (
                                    "无响应"
                                  ) : r && r.latencyMs !== null ? (
                                    <NumCell value={fm.latency(r.latencyMs)} align="left" />
                                  ) : (
                                    <span className="text-zinc-400">—</span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex h-3 items-center gap-1 text-[9.5px]">
                                  {multiMembers && !isUnresp && (
                                    <span className="hidden lg:inline-flex items-center gap-0.5" aria-hidden="true">
                                      {col.targetIds.slice(0, 5).map((tid) => {
                                        const mr = node.readings[tid];
                                        const dotCls =
                                          mr?.state === "unresponsive" || (mr?.lossPct ?? 0) >= 3
                                            ? "bg-rose-500"
                                            : (mr?.lossPct ?? 0) >= 1 || mr?.latencySeverity === "warn"
                                              ? "bg-amber-400"
                                              : mr && mr.latencyMs !== null
                                                ? "bg-emerald-500/80"
                                                : "bg-zinc-300 dark:bg-zinc-700";
                                        return (
                                          <span
                                            key={tid}
                                            className={`h-1.5 w-1.5 rounded-full ${dotCls}`}
                                          />
                                        );
                                      })}
                                    </span>
                                  )}
                                  {hasLoss ? (
                                    <span className={lossTextClass(r?.lossPct)}>
                                      {fm.loss(r?.lossPct).text}
                                    </span>
                                  ) : (
                                    <span className="invisible" aria-hidden="true">
                                      0%
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                          );
                        })}

                        {/* 海外列（按运营商合并模式固定对齐 Colex 8 列矩阵，无海外探测目标时展示 —） */}
                        {showSyntheticOverseas && (
                          <td className="px-1.5 lg:px-2 py-2 font-mono whitespace-nowrap">
                            <div className="leading-tight">
                              <div
                                className={`font-medium ${latencyTextClass(
                                  overseas?.latencySeverity,
                                  ovUnresp
                                )}`}
                              >
                                {ovUnresp ? (
                                  "无响应"
                                ) : overseas && overseas.latencyMs !== null ? (
                                  <NumCell value={fm.latency(overseas.latencyMs)} align="left" />
                                ) : (
                                  <span className="text-zinc-400">—</span>
                                )}
                              </div>
                              <div className="mt-0.5 flex h-3 items-center text-[9.5px]">
                                {ovHasLoss ? (
                                  <span className={lossTextClass(overseas?.lossPct)}>
                                    {fm.loss(overseas?.lossPct).text}
                                  </span>
                                ) : (
                                  <span className="invisible" aria-hidden="true">0%</span>
                                )}
                              </div>
                            </div>
                          </td>
                        )}

                        {/* 抖动列（来自 SDK node.summary.reading.jitterMs） */}
                        <td className="px-1.5 lg:px-2 py-2 font-mono whitespace-nowrap">
                          <div className="leading-tight">
                            <div
                              className={`font-medium ${
                                sr.jitterMs !== null && sr.jitterMs >= 30
                                  ? "text-[var(--obs-gold)]"
                                  : "text-zinc-600 dark:text-zinc-300"
                              }`}
                            >
                              {sr.jitterMs !== null ? (
                                <NumCell value={fm.latency(sr.jitterMs)} align="left" />
                              ) : (
                                <span className="text-zinc-400">—</span>
                              )}
                            </div>
                            <div className="mt-0.5 flex h-3 items-center text-[9.5px]">
                              <span className="invisible" aria-hidden="true">0%</span>
                            </div>
                          </div>
                        </td>

                        <td className="py-2 pl-0.5 pr-2 text-right">
                          <span
                            aria-hidden="true"
                            className="inline-block text-sm leading-none text-zinc-300 dark:text-zinc-700 group-hover:text-zinc-900 dark:group-hover:text-zinc-200 transition-colors"
                          >
                            ›
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* 多节点对比浮层弹窗（点击立即打开，内部呈现加载/失败/重试态，不砸主表） */}
      {compareOpen && (
        <NqCompareModal
          compareRes={compareRes}
          selectedCount={compareSids.length}
          range={range}
          modeLabel={modeLabel}
          onClearAndClose={() => {
            setCompareOpen(false);
            setCompareSids([]);
          }}
          onClose={() => setCompareOpen(false)}
        />
      )}

      {/* 单线路跨节点排名与叠加曲线弹层（点击 ↗ 立即打开，内部呈现加载/失败/重试态，不砸主表） */}
      {focusTargetId && (
        <NqTargetModal
          targetRes={targetRes}
          targetMeta={focusTargetMeta}
          boardNodesBySid={boardNodesBySid}
          range={range}
          modeLabel={modeLabel}
          activeSlot={activeSlot}
          peakMode={peakMode}
          peakHours={peakHours}
          onOpenNode={(sid) => setDrawerSid(sid)}
          onClose={() => setFocusTargetId(null)}
        />
      )}

      {/* 节点详情侧滑抽屉（支持 ↑/↓ 切节点、抽屉内切范围/晚高峰、ISP Solo 聚焦、完整 IP 与流媒体） */}
      {drawerNode && (
        <NqNodeDrawer
          node={drawerNode}
          position={{ index: drawerIdx, total: displayedNodes.length }}
          range={range}
          endAt={board.endAt}
          peakMode={peakMode}
          peakSupported={board.peak.supported}
          peakHours={peakHours}
          activeSlot={activeSlot}
          targets={board.targets}
          isCompared={compareSids.includes(drawerNode.sid)}
          onToggleCompare={() => toggleCompareSid(drawerNode.sid)}
          onRangeChange={changeRange}
          onTogglePeak={togglePeak}
          onStepNode={(delta) => {
            const next = displayedNodes[drawerIdx + delta];
            if (next) setDrawerSid(next.sid);
          }}
          onOpenTarget={(tid) => {
            setDrawerSid(null);
            setFocusTargetId(tid);
          }}
          onClose={() => setDrawerSid(null)}
        />
      )}
    </div>
  );
}
