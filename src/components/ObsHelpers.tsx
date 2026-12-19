import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

/* ==========================================================================
   1. SLIDING GOLD-GLOW TAB UNDERLINE (A7, C16)
      Uses GPU-only transform (translate3d + scaleX) + opacity matching
      Part 1 `.obs-tabs`, `.obs-tab-btn`, and `.obs-tab-indicator`.
   ========================================================================== */

export interface SlidingTabItem<T extends string = string> {
  id: T;
  label: string;
}

export interface SlidingTabIndicatorProps {
  /** Ref to the `.obs-tabs` container element. */
  containerRef: RefObject<HTMLElement | null>;
  /** Currently active tab key (triggers re-measurement when changed). */
  activeKey: string;
  /** Optional custom attribute selector; defaults to `[role="tab"][aria-selected="true"]`. */
  activeSelector?: string;
}

const INDICATOR_BASE_PX = 100;

export const SlidingTabIndicator = memo(function SlidingTabIndicator({
  containerRef,
  activeKey,
  activeSelector = '[role="tab"][aria-selected="true"]',
}: SlidingTabIndicatorProps) {
  const [geom, setGeom] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const hasMeasuredRef = useRef(false);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(activeSelector);
    if (!activeEl) {
      setGeom((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    setGeom({
      left: aRect.left - cRect.left,
      width: aRect.width,
      ready: aRect.width > 0,
    });
  }, [containerRef, activeSelector]);

  useLayoutEffect(() => {
    measure();
    const id = requestAnimationFrame(() => {
      hasMeasuredRef.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, [activeKey, measure]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    window.addEventListener("resize", measure, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [containerRef, measure]);

  const scaleX = geom.width > 0 ? geom.width / INDICATOR_BASE_PX : 0;

  return (
    <span
      className="obs-tab-indicator"
      aria-hidden="true"
      style={{
        width: `${INDICATOR_BASE_PX}px`,
        opacity: geom.ready ? 1 : 0,
        transform: `translate3d(${geom.left.toFixed(1)}px, 0, 0) scaleX(${scaleX.toFixed(4)})`,
        // Prevent initial slide-in from x=0 on first mount; reduced-motion handled in style.css
        transition: hasMeasuredRef.current ? undefined : "none",
      }}
    />
  );
});

export interface SlidingTabsProps<T extends string = string> {
  tabs: ReadonlyArray<SlidingTabItem<T>>;
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}

/**
 * Convenience wrapper combining `.obs-tabs`, `.obs-tab-btn`, and `SlidingTabIndicator`.
 */
export function SlidingTabs<T extends string = string>({
  tabs,
  activeId,
  onChange,
  ariaLabel = "Section tabs",
  className = "",
}: SlidingTabsProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);

  return (
    <div ref={listRef} role="tablist" aria-label={ariaLabel} className={`obs-tabs ${className}`}>
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className="obs-tab-btn"
          >
            {tab.label}
          </button>
        );
      })}
      <SlidingTabIndicator containerRef={listRef} activeKey={activeId} />
    </div>
  );
}

export interface SlidingNavThumbProps {
  containerRef: RefObject<HTMLElement | null>;
  activeKey: string;
  activeSelector?: string;
}

/**
 * Sliding glowing amber-gold pill capsule behind active top-navigation links.
 * Uses GPU-only transform + width/height measurement; zero layout shift.
 */
export const SlidingNavThumb = memo(function SlidingNavThumb({
  containerRef,
  activeKey,
  activeSelector = 'a[aria-current="page"]',
}: SlidingNavThumbProps) {
  const [geom, setGeom] = useState<{ left: number; top: number; width: number; height: number; ready: boolean }>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
  });
  const mountedRef = useRef(false);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(activeSelector);
    if (!activeEl) {
      setGeom((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    setGeom({
      left: aRect.left - cRect.left + container.scrollLeft,
      top: aRect.top - cRect.top,
      width: aRect.width,
      height: aRect.height,
      ready: aRect.width > 0 && aRect.height > 0,
    });
  }, [containerRef, activeSelector]);

  useLayoutEffect(() => {
    measure();
    const id = requestAnimationFrame(() => {
      mountedRef.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, [activeKey, measure]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    window.addEventListener("resize", measure, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [containerRef, measure]);

  return (
    <span
      className="obs-nav-thumb"
      aria-hidden="true"
      style={{
        width: `${geom.width.toFixed(1)}px`,
        height: `${geom.height.toFixed(1)}px`,
        opacity: geom.ready ? 1 : 0,
        transform: `translate3d(${geom.left.toFixed(1)}px, ${geom.top.toFixed(1)}px, 0)`,
        transition: mountedRef.current ? undefined : "none",
      }}
    />
  );
});

/* ==========================================================================
   2. PASSIVE rAF-THROTTLED HEADER SCROLL HOOK (C16)
      Toggles `data-scrolled="true"|"false"` on a target header ref or `.ds-nav-bg`
      so the slim top bar shifts smoothly from transparent to an opaque surface.
   ========================================================================== */

export interface UseScrolledHeaderOptions {
  /** Optional direct ref to your header element. */
  headerRef?: RefObject<HTMLElement | null>;
  /** Fallback CSS selector if headerRef is not passed (defaults to official `.ds-nav-bg`). */
  selector?: string;
  /** Vertical scroll offset in px before enabling blur (default: 12). */
  threshold?: number;
}

export function useScrolledHeader({
  headerRef,
  selector = ".ds-header-bar",
  threshold = 12,
}: UseScrolledHeaderOptions = {}): boolean {
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let lastState: boolean | null = null;

    const apply = () => {
      rafId = 0;
      const next = window.scrollY > threshold;
      if (next === lastState) return;
      lastState = next;
      setIsScrolled(next);

      const target = headerRef?.current ?? document.querySelector<HTMLElement>(selector);
      if (target) {
        target.setAttribute("data-scrolled", next ? "true" : "false");
      }
    };

    const onScroll = () => {
      if (rafId === 0) {
        rafId = requestAnimationFrame(apply);
      }
    };

    apply();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== 0) cancelAnimationFrame(rafId);
    };
  }, [headerRef, selector, threshold]);

  return isScrolled;
}

/* ==========================================================================
   3. FAINT SKELETON SEGMENT STRIP LOADER (A7)
      Matches Part 1 `.obs-skeleton-strip` and `.obs-skeleton-seg`.
   ========================================================================== */

export interface SkeletonStripProps {
  segments?: number;
  height?: number;
  className?: string;
}

export const SkeletonStrip = memo(function SkeletonStrip({
  segments = 12,
  height = 12,
  className = "",
}: SkeletonStripProps) {
  const count = Math.max(1, Math.min(32, segments));
  return (
    <div
      className={`obs-skeleton-strip ${className}`}
      role="status"
      aria-label="Loading"
    >
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className="obs-skeleton-seg"
          style={{ height: `${height}px` }}
        />
      ))}
    </div>
  );
});