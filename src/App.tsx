import {Background} from "./Appearance";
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

/** 顶栏右上角 Adam 状态胶囊（● 10/10 在线 | ¥2,832.20 👁），严格使用真实 SDK overview 与 assetPreview */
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
      <Background/>
      {/* 顶栏：z-40 高不透明靛蓝底（杜绝滚动透影）+ 底部常显琥珀-靛蓝流光线；独立单页模式只展示服务状态专属页头 */}
      <header
        ref={headerRef}
        className={`ds-header-bar ${cfg.navigation.scroll === "fixed" && !isStandalone ? "sticky top-0 z-40" : "relative z-40"} border-b`}
      >
        <div className={`mx-auto flex h-12 w-full ${shellMaxW} items-center justify-between gap-3 ${shellPadX}`}>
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

        {/* 移动端完整导航（分段导航条 + 登录/后台入口） */}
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
          className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-amber-500/30 bg-amber-50/95 dark:bg-amber-950/95 px-4 py-2.5 text-center text-xs font-medium text-amber-800 dark:text-amber-200 shadow-lg "
        >
          {conn.state === "offline"
            ? "与主控的实时连接已中断，当前展示为最后一次成功接收的数据。"
            : "实时通道正在重连，恢复后将自动刷新最新状态。"}
        </div>
      )}

      {/* 主内容区：仅在路由视图过渡期间挂局部槽位，锁死顶栏与导航静止不动 */}
      <main
        data-ds-main="" data-page={route.page}
        className={`@container/main mx-auto w-full ${shellMaxW} flex-1 ${shellPadX} py-5 sm:py-6`}
      >
        {route.page!=="home" && route.page!=="other" && <div aria-hidden="true" className="atlas-coordinate">
          <span>✧</span>{{node:"01  /  NODE TELEMETRY","network-quality":"02  /  NETWORK QUALITY","service-status":"03  /  SERVICE STATUS"}[route.page]}<i/>
        </div>}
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
