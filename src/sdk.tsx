import { useCallback, useMemo, useSyncExternalStore } from "react";
import type {
  DStatusTheme,
  Formatted,
  PurchaseOffer,
  Resource,
  ResourceStore,
  Severity,
  Store,
  TagView
} from "./dstatus-theme";
import { SdkIcon } from "./components/SdkIcon";

export function getSdk(): DStatusTheme {
  return window.DStatusTheme;
}

const EMPTY_RESOURCE: Resource<never> = {
  data: null,
  availability: "unsupported",
  phase: "ready",
  freshness: "stale",
  error: null,
  receivedAt: null
};

const NOOP_SUBSCRIBE = () => () => undefined;

/**
 * 订阅任意 SDK Store：
 * - 以本地 current 快照 + Object.is 比对承接 subscribe 回调，既不会丢弃首次同步推送（修复 SPA 跨页首载等待），也不会产生多余重渲染；
 * - 去掉路由切换时的同步 flushSync，避免切回首页时阻塞主线程掉帧。
 */
export function useStore<T>(store: Store<T>): T {
  const controller = useMemo(() => {
    let current = store.get();
    return {
      read: () => current,
      subscribe: (notify: () => void) =>
        store.subscribe((next) => {
          if (!Object.is(current, next)) {
            current = next;
            notify();
          }
        })
    };
  }, [store]);
  return useSyncExternalStore(controller.subscribe, controller.read, controller.read);
}

/** 订阅任意 SDK ResourceStore，附带稳定的 refresh() */
export function useResource<T>(
  store: ResourceStore<T>
): Resource<T> & { refresh: () => Promise<Resource<T>> } {
  const r = useStore(store);
  return useMemo(() => ({ ...r, refresh: () => store.refresh() }), [r, store]);
}

/** 订阅可能为 null 的按需 ResourceStore（例如网络质量对比/单目标视图） */
export function useOptionalResource<T>(
  store: ResourceStore<T> | null
): (Resource<T> & { refresh: () => Promise<Resource<T>> }) | null {
  const controller = useMemo(() => {
    if (!store) {
      return {
        read: () => EMPTY_RESOURCE as Resource<T>,
        subscribe: NOOP_SUBSCRIBE
      };
    }
    let current = store.get();
    return {
      read: () => current,
      subscribe: (notify: () => void) =>
        store.subscribe((next) => {
          if (!Object.is(current, next)) {
            current = next;
            notify();
          }
        })
    };
  }, [store]);
  const snap = useSyncExternalStore(controller.subscribe, controller.read, controller.read);
  return useMemo(
    () => (store ? { ...snap, refresh: () => store.refresh() } : null),
    [snap, store]
  );
}

export type LayoutWidthMode = "adaptive" | "focused" | "full";
type StoredLayoutWidth = LayoutWidthMode | "default";

const LAYOUT_WIDTH_STORAGE_KEY = "layoutWidth";

interface ThemeUserSettings {
  accentColor: string;
  density: "comfortable" | "compact";
  layoutWidth: LayoutWidthMode;
  showIspRoutes: boolean;
  showSparklines: boolean;
}

/** 订阅站点配置（后台修改配置或主题设置后自动响应更新） */
export function useConfig() {
  const cfg = useResource(getSdk().configuration);
  return cfg.data ?? getSdk().config;
}

/** 从 configuration.themeSettings 读取主题自定义配置（带类型安全默认值） */
function readLiteOverride() {
  return getSdk().storage.get<boolean | null>("atlas.lite", null);
}

export function useLite() {
  const configured = useConfig().themeSettings?.lite === true;
  const override = useSyncExternalStore(listenLite, readLiteOverride, readLiteOverride);
  return {
    lite: typeof override === "boolean" ? override : configured,
    setLite(value: boolean | null) {
      // null 表示持续跟随站点，而非复制当前设置。
      getSdk().storage.set("atlas.lite", value);
      window.dispatchEvent(new Event("atlas-lite"));
    },
  };
}
function listenLite(notify:()=>void){
 window.addEventListener("atlas-lite",notify);
 return ()=>window.removeEventListener("atlas-lite",notify);
}
export function useThemeSettings(): ThemeUserSettings {
  const cfg = useConfig();
  const raw = (cfg.themeSettings ?? {}) as Record<string, unknown>;
  return useMemo(
    () => ({
      accentColor:
        typeof raw.accentColor === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw.accentColor)
          ? raw.accentColor
          : "",
      density: raw.density === "compact" ? "compact" : "comfortable",
      layoutWidth:
        raw.layoutWidth === "focused" || raw.layoutWidth === "full"
          ? raw.layoutWidth
          : "adaptive",
      showIspRoutes: raw.showIspRoutes !== false,
      showSparklines: raw.showSparklines !== false
    }),
    [raw.accentColor, raw.density, raw.layoutWidth, raw.showIspRoutes, raw.showSparklines]
  );
}

/** 访客本机画布宽度偏好（未覆盖时遵循站长主题设置 layoutWidth） */
export function useLayoutWidth(): {
  effective: LayoutWidthMode;
  override: StoredLayoutWidth;
  setOverride: (next: StoredLayoutWidth) => void;
  resetOverride: () => void;
} {
  const ds = getSdk();
  const settings = useThemeSettings();
  const subscribe = useCallback(
    (notify: () => void) =>
      ds.storage.subscribe<string>(LAYOUT_WIDTH_STORAGE_KEY, "default", () => notify()),
    [ds]
  );
  const get = useCallback((): StoredLayoutWidth => {
    const val = ds.storage.get<string>(LAYOUT_WIDTH_STORAGE_KEY, "default");
    return val === "adaptive" || val === "focused" || val === "full" ? val : "default";
  }, [ds]);
  const override = useSyncExternalStore(subscribe, get, get);
  const effective: LayoutWidthMode = override === "default" ? settings.layoutWidth : override;
  const setOverride = useCallback(
    (next: StoredLayoutWidth) => {
      ds.storage.set<string>(LAYOUT_WIDTH_STORAGE_KEY, next);
    },
    [ds]
  );
  const resetOverride = useCallback(() => {
    ds.storage.set<string>(LAYOUT_WIDTH_STORAGE_KEY, "default");
  }, [ds]);
  return { effective, override, setOverride, resetOverride };
}

/** 零布局抖动格式化数字格 */
export function NumCell({
  value,
  className = "",
  unitClassName = "text-zinc-500 dark:text-zinc-400 text-[0.85em]",
  align = "right"
}: {
  value: Formatted;
  className?: string;
  unitClassName?: string;
  align?: "left" | "right";
}) {
  if (align === "left") {
    return (
      <span
        className={`inline-flex items-baseline whitespace-nowrap tabular-nums ${className}`}
        title={value.fullText}
      >
        <span>{value.num}</span>
        {value.unit && (
          <span className={`ml-[0.2em] font-medium ${unitClassName}`}>{value.unit}</span>
        )}
      </span>
    );
  }
  return (
    <span className={`ds-val ${className}`} title={value.fullText}>
      <span className="ds-cell" data-ph={value.placeholder.num}>
        <span>{value.num}</span>
      </span>
      {(value.unit || value.placeholder.unit) && (
        <span className={`ds-cell ds-unit ${unitClassName}`} data-ph={value.placeholder.unit}>
          <span>{value.unit}</span>
        </span>
      )}
    </span>
  );
}

/** 按官方 severity 映射极简克制的语义色 */
export function severityTone(
  level: Severity | "offline" | "ok" | "warn" | "critical" | "unknown"
): {
  dot: string;
  badge: string;
  bar: string;
  text: string;
} {
  switch (level) {
    case "ok":
      return {
        dot: "bg-emerald-500",
        badge:
          "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        bar: "bg-emerald-500",
        text: "text-emerald-600 dark:text-emerald-400"
      };
    case "warn":
      return {
        dot: "bg-amber-500",
        badge: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20",
        bar: "bg-amber-500",
        text: "text-amber-600 dark:text-amber-400"
      };
    case "critical":
      return {
        dot: "bg-rose-500",
        badge: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20",
        bar: "bg-rose-500",
        text: "text-rose-600 dark:text-rose-400"
      };
    case "offline":
      return {
        dot: "bg-zinc-400 dark:bg-zinc-600",
        badge: "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/20",
        bar: "bg-zinc-400 dark:bg-zinc-600",
        text: "text-zinc-500 dark:text-zinc-400"
      };
    default:
      return {
        dot: "bg-zinc-400",
        badge: "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/20",
        bar: "bg-zinc-400",
        text: "text-zinc-500 dark:text-zinc-400"
      };
  }
}

/** 校验并应用真实标签配色，保持浅深色模式均清晰易读 */
function isHexColor(v: string | null | undefined): v is string {
  return typeof v === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v.trim());
}

/** 渲染单个真实彩色/图标/外链标签（遵循 TagView 契约） */
export function TagPill({
  tag,
  onClick,
  compact = false
}: {
  tag: TagView;
  onClick?: (name: string) => void;
  compact?: boolean;
}) {
  const hex = isHexColor(tag.color) ? tag.color.trim() : null;
  const style = hex
    ? {
        borderColor: `color-mix(in srgb, ${hex} 34%, transparent)`,
        backgroundColor: `color-mix(in srgb, ${hex} 11%, transparent)`
      }
    : undefined;
  const cls = `inline-flex items-center gap-1 rounded-md border ${
    compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
  } font-medium transition-colors ${
    hex
      ? "text-zinc-800 dark:text-zinc-100"
      : "border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300"
  }`;

  const content = (
    <>
      {hex && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: hex }}
          aria-hidden="true"
        />
      )}
      {tag.icon && <SdkIcon name={tag.icon} size={11} className="shrink-0 opacity-75" />}
      <span className="max-w-[12rem] truncate">{tag.name}</span>
    </>
  );

  if (tag.href) {
    return (
      <a
        href={tag.href}
        target={tag.newWindow ? "_blank" : undefined}
        rel={tag.newWindow ? "noopener noreferrer" : undefined}
        style={style}
        className={`${cls} hover:opacity-85`}
        title={tag.name}
      >
        {content}
      </a>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={() => onClick(tag.name)}
        style={style}
        className={`${cls} hover:opacity-85 cursor-pointer`}
        title={`按标签「${tag.name}」筛选`}
      >
        {content}
      </button>
    );
  }
  return (
    <span style={style} className={cls} title={tag.name}>
      {content}
    </span>
  );
}

/** 官方公开购买报价条（仅消费服务端公开的 PurchaseOffer） */
export function PurchaseBar({
  offer,
  compact = false
}: {
  offer: PurchaseOffer;
  compact?: boolean;
}) {
  const fm = getSdk().format;
  const priceText =
    offer.price !== null && offer.currency
      ? `${fm.money(offer.price, offer.currency).text}/${fm.billingCycle(offer.cycle, offer.periodDays).text}`
      : null;
  const firstRef = offer.referencePrices[0];
  const ref =
    firstRef && !(offer.cycle === "monthly" && firstRef.currency === offer.currency)
      ? fm.priceReference(firstRef).text
      : null;
  const specParts: string[] = [];
  if (offer.specs.cores) specParts.push(`${offer.specs.cores}C`);
  if (offer.specs.memory) specParts.push(fm.bytes(offer.specs.memory).text);
  if (offer.specs.disk) specParts.push(fm.bytes(offer.specs.disk).text);
  if (offer.specs.trafficUnlimited) specParts.push("不限量");
  else if (offer.specs.trafficLimit) specParts.push(`${fm.bytes(offer.specs.trafficLimit).text}/月`);
  const stableText =
    offer.stableFor !== null && offer.stableFor >= 86400
      ? `已稳定运行 ${Math.floor(offer.stableFor / 86400)} 天`
      : offer.stableFor !== null && offer.stableFor >= 3600
        ? `已稳定运行 ${Math.floor(offer.stableFor / 3600)} 小时`
        : null;

  if (compact) {
    return (
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-zinc-100 dark:border-zinc-800/75 pt-2.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5 truncate">
          {offer.merchantName && (
            <span className="truncate text-zinc-500 dark:text-zinc-400">
              {offer.merchantName}
            </span>
          )}
          {priceText && (
            <span className="shrink-0 font-medium tabular-nums text-zinc-800 dark:text-zinc-200">
              {priceText}
            </span>
          )}
        </div>
        <a
          href={offer.href}
          target="_blank"
          rel="noopener noreferrer"
          data-reload=""
          className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
        >
          <span>同款</span>
          <span aria-hidden="true">↗</span>
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60 px-3.5 py-2.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        {offer.merchantName && (
          <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
            {offer.merchantName}
          </span>
        )}
        {priceText && (
          <span className="shrink-0 font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
            {priceText}
          </span>
        )}
        {ref && ref !== priceText && (
          <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
            {ref}
          </span>
        )}
        {specParts.length > 0 && (
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {specParts.join(" · ")}
          </span>
        )}
        {stableText && (
          <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
            {stableText}
          </span>
        )}
      </div>
      <a
        href={offer.href}
        target="_blank"
        rel="noopener noreferrer"
        data-reload=""
        className="shrink-0 inline-flex items-center gap-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-800 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-500 transition-colors"
      >
        <span>查看同款</span>
        <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}

/** GPU 合成 Adam 风格长方形小块微光段条（直角/1px 微圆角矩形块 + 块间细缝 + 柔和渐变与微光扫过） */
export function MetricBar({
  percent,
  severity = "ok",
  heightClass = "h-[4px]",
  tone: mode = "semantic",
  accent,
  segmented = true
}: {
  percent: number | null;
  severity?: Severity | "offline";
  heightClass?: string;
  tone?: "semantic" | "monochrome";
  accent?: "gold" | "blue" | "purple";
  segmented?: boolean;
}) {
  const clamped =
    typeof percent === "number" && Number.isFinite(percent)
      ? Math.max(0, Math.min(100, percent))
      : 0;
  // 非零数值至少点亮首段微矩形（5%），0% 保持静默矩形底轨
  const visualPct = clamped > 0 ? Math.max(clamped, 5) : 0;
  const isWarnOrCrit = severity === "warn" || severity === "critical";
  const isOffline = severity === "offline";
  const barClass = isWarnOrCrit
    ? `obs-bar-fill--${severity}`
    : !isOffline && accent
      ? `obs-bar-fill--${accent}`
      : mode === "monochrome" && severity === "ok"
        ? "obs-bar-fill--mono"
        : severityTone(severity).bar;
  const accentKey = isWarnOrCrit ? severity : accent ?? "gold";
  const showSheen = visualPct > 0 && !isOffline;

  return (
    <div
      className={`ds-bar-track ${segmented ? "obs-seg-bar" : ""} w-full ${heightClass}`}
      data-accent={accentKey}
    >
      <div
        className="obs-seg-fill-clip"
        style={{ clipPath: `inset(0 ${(100 - visualPct).toFixed(2)}% 0 0)` }}
      >
        <div className={`obs-seg-fill ${barClass}`} />
        {showSheen && <span className="obs-seg-sheen" aria-hidden="true" />}
      </div>
    </div>
  );
}

/** 地区国旗 / 图标原语：国家代码展示真实国旗 SVG，LO（本地）用房屋图标，其余用全球图标，彻底杜绝文本方块占位 */
export function RegionIcon({
  region,
  size = "sm",
  title
}: {
  region: { flagUrl?: string | null; kind?: string | null; code?: string | null };
  size?: "xs" | "sm" | "md" | "lg";
  title?: string;
}) {
  const dims =
    size === "xs"
      ? { w: 14, h: 10, cls: "h-2.5 w-3.5", svg: 11 }
      : size === "md"
        ? { w: 18, h: 13, cls: "h-3.5 w-4.5", svg: 13 }
        : size === "lg"
          ? { w: 22, h: 16, cls: "h-4 w-5.5", svg: 15 }
          : { w: 16, h: 12, cls: "h-3 w-4", svg: 12 };

  if (region.flagUrl) {
    return (
      <img
        src={region.flagUrl}
        alt={title || ""}
        title={title}
        width={dims.w}
        height={dims.h}
        className={`${dims.cls} shrink-0 rounded-[2px] object-cover ring-1 ring-black/10 dark:ring-white/15`}
      />
    );
  }

  const isLocal = region.kind === "local" || region.code === "LO";
  return (
    <span
      className={`inline-flex ${dims.cls} shrink-0 items-center justify-center text-zinc-500 dark:text-zinc-400`}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      {isLocal ? (
        <svg
          viewBox="0 0 24 24"
          width={dims.svg}
          height={dims.svg}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12l-2 0l9 -9l9 9l-2 0" />
          <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7" />
          <path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 24 24"
          width={dims.svg}
          height={dims.svg}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8M3.6 15h16.8" />
          <path d="M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18" />
        </svg>
      )}
    </span>
  );
}

/** 操作系统图标原语：优先渲染真实系统 Logo SVG，未知系统回退终端图标 */
export function OsIcon({
  os,
  size = "sm"
}: {
  os: { iconUrl?: string | null; platform?: string | null };
  size?: "sm" | "md";
}) {
  const px = size === "md" ? 14 : 12;
  const cls = size === "md" ? "h-3.5 w-3.5" : "h-3 w-3";
  if (os.iconUrl) {
    const invertInDark = /\/(apple|linux)\.svg(?:$|[?#])/i.test(os.iconUrl);
    return (
      <img
        src={os.iconUrl}
        alt=""
        width={px}
        height={px}
        className={`${cls} shrink-0 object-contain${invertInDark ? " dark:invert dark:opacity-90" : ""}`}
      />
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width={px}
      height={px}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`${cls} shrink-0 text-zinc-400 dark:text-zinc-500`}
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9l3 3l-3 3M13 15h4" />
    </svg>
  );
}

/** 统一资源门禁 / 错误 / 空态提示框 */
export function ResourceBanner({
  title,
  detail,
  onRetry,
  actionLabel = "重新加载"
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
  actionLabel?: string;
}) {
  return (
    <div className="ds-surface rounded-xl border px-5 py-8 text-center">
      <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{title}</p>
      {detail && <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">{detail}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
