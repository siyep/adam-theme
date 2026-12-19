import { Component, lazy, Suspense, useLayoutEffect, useState } from "react";
import { getSdk, useStore, useLite } from "./sdk";

export type Mode = "follow" | "dark" | "light";
const root = document.documentElement;
const subscribers = new Set<(mode: Mode) => void>();
function preference(): Mode {
  let value: string | null;
  try {
    value = localStorage.getItem("adam-observatory:mode");
  } catch {
    return "follow";
  }
  return value === "dark" || value === "light" ? value : "follow";
}
export function usePalette() {
  const panel = useStore(getSdk().colorMode);
  const [choice, update] = useState(preference);
  useLayoutEffect(() => {
    subscribers.add(update);
    return () => {
      subscribers.delete(update);
    };
  }, []);
  const mode = choice === "follow" ? panel.mode : choice;
  useLayoutEffect(() => {
    root.dataset.atlas = mode;
  }, [mode]);
  return {
    mode,
    choice,
    set(next: Mode) {
      try {
        localStorage.setItem("adam-observatory:mode", next);
      } catch {
        /* session-only switch */
      }
      root.dataset.atlas = next === "follow" ? getSdk().colorMode.get().mode : next;
      subscribers.forEach((fn) => fn(next));
    },
  };
}

function engine(name: "Night" | "Day", load: () => Promise<{ default: () => React.JSX.Element }>) {
  let attempt = 0,
    pending: ReturnType<typeof load> | undefined;
  function request() {
    const file = import.meta.env.DEV ? "./" + name + ".tsx" : "./" + name + ".js";
    return (pending ??= (attempt ? import(/* @vite-ignore */ `${file}?retry=${attempt}`) : load()).catch(
      (err: unknown) => {
        pending = undefined;
        attempt++;
        throw err;
      },
    ) as ReturnType<typeof load>);
  }
  return class BackgroundBoundary extends Component {
    state = { failed: false, View: lazy(request) };
    static getDerivedStateFromError() {
      return { failed: true };
    }
    render() {
      const { View, failed } = this.state;
      if (failed)
        return (
          <button
            className="atlas-retry"
            onClick={() => this.setState({ failed: false, View: lazy(request) })}
          >
            重试加载背景
          </button>
        );
      return (
        <Suspense fallback={null}>
          <View />
        </Suspense>
      );
    }
  };
}
const Night = engine("Night", () => import("./Night"));
const Day = engine("Day", () => import("./Day"));
export function Background() {
  const { mode } = usePalette();
  const { lite } = useLite();
  return lite ? <div className="atlas-lite" aria-hidden="true" /> : mode === "dark" ? <Night /> : <Day />;
}
