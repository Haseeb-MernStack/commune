import { useSyncExternalStore } from "react";

/** How often relative times ("5m") are refreshed. One timer for the whole page. */
export const CLOCK_INTERVAL_MS = 15_000;

let now = Date.now();
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function tick() {
  now = Date.now();
  listeners.forEach((listener) => listener());
}

function start() {
  if (timer === null && document.visibilityState !== "hidden") {
    timer = setInterval(tick, CLOCK_INTERVAL_MS);
  }
}

function stop() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

// Nothing to update in a hidden tab; catch up at once when it is shown again.
function onVisibilityChange() {
  if (document.visibilityState === "hidden") {
    stop();
  } else {
    tick();
    start();
  }
}

/** The timer runs only while something on the page shows a relative time. */
export function subscribeClock(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    now = Date.now();
    document.addEventListener("visibilitychange", onVisibilityChange);
    start();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}

export const getClockNow = () => now;

/** The current time, refreshed every CLOCK_INTERVAL_MS by the page's single shared timer. */
export function useNow(): number {
  return useSyncExternalStore(subscribeClock, getClockNow);
}
