import { logger } from "../config/logger.js";

const VERCEL_REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

interface RequestContextStore {
  get?: () => { waitUntil?: (promise: Promise<unknown>) => void } | undefined;
}

/** How long a shutting-down server waits for background work before exiting anyway. */
export const BACKGROUND_SHUTDOWN_TIMEOUT_MS = 5_000;

/** Non-urgent tasks started by runInBackground that have not settled yet. */
const runningTasks = new Set<Promise<unknown>>();

/**
 * Starts non-urgent work in the background without blocking the HTTP response.
 * When running on Vercel, registers the promise with `waitUntil` so the serverless
 * function stays alive until it settles. Any rejection or synchronous throw is
 * caught and logged once so it never becomes an unhandled rejection.
 */
export function runInBackground(task: () => Promise<unknown>, label: string): void {
  let promise: Promise<unknown>;
  try {
    promise = Promise.resolve(task());
  } catch (err) {
    logger.warn({ err: String(err), task: label }, "Background task failed");
    return;
  }

  const tracked = promise.catch((err: unknown) => {
    logger.warn({ err: String(err), task: label }, "Background task failed");
  });
  runningTasks.add(tracked);
  void tracked.finally(() => {
    runningTasks.delete(tracked);
  });

  const store = (globalThis as Record<symbol, RequestContextStore | undefined>)[
    VERCEL_REQUEST_CONTEXT
  ];
  try {
    store?.get?.()?.waitUntil?.(tracked);
  } catch (err) {
    logger.warn({ err: String(err), task: label }, "Failed to register background task");
  }
}

/**
 * Waits for background tasks started before shutdown to settle, up to `limitMs`.
 * Tasks still running when the limit passes are left behind; the caller should
 * then close the database and exit. On Vercel, `waitUntil` already covers this.
 */
export async function waitForBackgroundTasks(
  limitMs: number = BACKGROUND_SHUTDOWN_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (runningTasks.size > 0) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const limitPassed = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), remainingMs);
      timer.unref?.();
    });
    const outcome = await Promise.race([
      Promise.allSettled([...runningTasks]).then(() => "settled" as const),
      limitPassed,
    ]);
    clearTimeout(timer);
    if (outcome === "timeout") break;
  }

  if (runningTasks.size > 0) {
    logger.warn(
      { remaining: runningTasks.size },
      "Background tasks still running after shutdown timeout",
    );
  }
}
