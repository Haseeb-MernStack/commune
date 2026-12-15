/**
 * Runs `task` when the browser has nothing better to do, so work that the first screen does not
 * need stays off the start-up path. It uses `requestIdleCallback` with a `timeout` (so the task
 * still runs on a busy page), and a plain `setTimeout` where that is missing (Safari).
 *
 * Returns a function that cancels the task if it has not run yet. An error in the task is not
 * caught here, so the global error reporting sees it.
 */
export interface IdleOptions {
  /** The longest the task may wait for an idle moment, in milliseconds. */
  timeout?: number;
  /** How long to wait before running when `requestIdleCallback` is missing. */
  fallbackDelay?: number;
}

export function whenIdle(task: () => void, options: IdleOptions = {}): () => void {
  const { timeout = 2000, fallbackDelay = 200 } = options;
  if (typeof window === "undefined") return () => undefined;
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(() => task(), { timeout });
    return () => window.cancelIdleCallback?.(handle);
  }
  const handle = window.setTimeout(task, fallbackDelay);
  return () => window.clearTimeout(handle);
}
