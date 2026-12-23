import { logger } from "../config/logger.js";

const VERCEL_REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

interface RequestContextStore {
  get?: () => { waitUntil?: (promise: Promise<unknown>) => void } | undefined;
}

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

  const store = (globalThis as Record<symbol, RequestContextStore | undefined>)[
    VERCEL_REQUEST_CONTEXT
  ];
  try {
    store?.get?.()?.waitUntil?.(tracked);
  } catch (err) {
    logger.warn({ err: String(err), task: label }, "Failed to register background task");
  }
}
