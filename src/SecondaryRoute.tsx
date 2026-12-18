import { Component, lazy, Suspense } from "react";
import type { RouteValue } from "./dstatus-theme";
import { ResourceBanner } from "./sdk";

type Pages = typeof import("./pages/Secondary");
let pending: Promise<Pages> | undefined;
let loaded: Pages | undefined;
let failures = 0;

function loadPages(): Promise<Pages> {
  if (pending) return pending;
  // Browsers can cache failed ES module URLs. Retry the same local chunk
  // with a fresh query, relative to this module (including nested SDK mounts).
  const path = import.meta.env.DEV ? "./pages/Secondary.tsx" : "./secondary.js";
  const request: Promise<Pages> = failures
    ? import(/* @vite-ignore */ `${path}?retry=${failures}`)
    : import("./pages/Secondary");
  pending = request.then(pages => (loaded = pages)).catch(error => {
    pending = undefined;
    failures++;
    throw error;
  });
  return pending;
}

export async function preloadSecondary(route: RouteValue) {
  if (!["node", "network-quality", "service-status"].includes(route.page)) return;
  // Avoid flashing the fallback on a fast direct visit. A stalled chunk
  // must not hold the first shell render or the SDK ready signal hostage.
  let timer: number | undefined;
  try {
    await Promise.race([
      loadPages(),
      new Promise<void>(resolve => { timer = window.setTimeout(resolve, 250); })
    ]);
  } catch {
    // A failed preload is recoverable. The route can request a fresh URL.
  } finally {
    window.clearTimeout(timer);
  }
}

export class SecondaryRoute extends Component<{ route: RouteValue }> {
  state = { failed: false, Page: loaded?.default ?? lazy(loadPages) };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  private retry = () => {
    // React.lazy also retains a rejected promise on the component type.
    this.setState({ failed: false, Page: lazy(loadPages) });
  };

  render() {
    const { failed, Page } = this.state;
    if (failed) return <ResourceBanner title="页面加载失败" actionLabel="重试" onRetry={this.retry} />;
    return (
      <Suspense fallback={<ResourceBanner title="正在加载…" />}>
        <Page route={this.props.route} />
      </Suspense>
    );
  }
}
