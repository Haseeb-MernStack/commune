import { AsyncLocalStorage } from "node:async_hooks";

/**
 * A time budget for each request, shared by everything that runs for it (including database
 * queries, through AsyncLocalStorage). Deliberately free of config imports (env, logger), like
 * queryTimeLimit.ts, so it can be loaded first.
 *
 * The platform kills a function at a fixed limit (see maxDuration in apps/api/vercel.json). A
 * request that makes several slow queries would otherwise run past it and fail with no log.
 * With a budget, the query time limit shrinks as the budget is used, and a request that has used
 * it all fails straight away with the generic 503.
 */

/** Default budget in milliseconds; `REQUEST_BUDGET_MS` overrides it. */
export const DEFAULT_REQUEST_BUDGET_MS = 8000;
/** For the few routes that legitimately do a lot of work (account deletion, export, admin). */
export const LONG_REQUEST_BUDGET_MS = 25_000;
/** Kept back so the 503 can still be sent after the last query is refused. */
export const BUDGET_RESERVE_MS = 250;
export const MIN_QUERY_MS = 100;

export function requestBudgetMs(): number {
  const fromEnv = Number(process.env.REQUEST_BUDGET_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_REQUEST_BUDGET_MS;
}

type Budget = {
  startedAt: number;
  deadline: number;
  aborted: boolean;
  label: () => string;
  /** When each query started, to say afterwards which one used the budget. */
  stages: { name: string; at: number }[];
  now: () => number;
  memo?: Map<string, Promise<unknown>>;
};

const storage = new AsyncLocalStorage<Budget>();

export function runWithBudget<T>(
  budgetMs: number,
  label: () => string,
  fn: () => T,
  now: () => number = Date.now,
): T {
  const startedAt = now();
  return storage.run(
    { startedAt, deadline: startedAt + budgetMs, aborted: false, label, stages: [], now },
    fn,
  );
}

/**
 * Shares one async lookup across callers within the current request budget, evicting
 * rejected promises so transient failures can be retried. Runs `fn` directly outside a
 * request budget.
 */
export function memoInRequest<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const budget = storage.getStore();
  if (!budget) return fn();
  budget.memo ??= new Map();
  const existing = budget.memo.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn().catch((err) => {
    if (budget.memo?.get(key) === promise) budget.memo.delete(key);
    throw err;
  });
  budget.memo.set(key, promise);
  return promise;
}

/** Clears a memoized entry for the current request so subsequent reads reload. */
export function clearRequestMemoKey(key: string): void {
  storage.getStore()?.memo?.delete(key);
}

/** Runs `fn` detached from the caller's request budget so shared work cannot be aborted by one caller disconnecting. */
export function runOutsideBudget<T>(fn: () => T): T {
  return storage.exit(fn);
}

/** Milliseconds left, or Infinity when the code is not running for a request (scripts, tests). */
export function remainingMs(): number {
  const b = storage.getStore();
  return b ? b.deadline - b.now() : Infinity;
}

export function isAborted(): boolean {
  return storage.getStore()?.aborted === true;
}

/** Called when the client has gone away before the answer was sent. */
export function markAborted(): void {
  const b = storage.getStore();
  if (b) b.aborted = true;
}

/**
 * The limit for the next query: what is left of the budget minus a small reserve, never more than
 * `ceiling` and never less than MIN_QUERY_MS. Returns null when nothing is left, or the client has
 * gone, meaning the query must not be sent.
 */
export function nextQueryLimitMs(ceiling: number, name: string): number | null {
  const b = storage.getStore();
  if (!b) return ceiling;
  if (b.aborted) return null;
  const left = b.deadline - b.now();
  if (left <= BUDGET_RESERVE_MS) return null;
  b.stages.push({ name, at: b.now() });
  return Math.min(ceiling, Math.max(MIN_QUERY_MS, left - BUDGET_RESERVE_MS));
}

/** What the log needs when a request ran out of time: the route, the time used and the slowest step. */
export function budgetReport(): {
  route: string;
  elapsedMs: number;
  aborted: boolean;
  slowestStage: string | null;
} | null {
  const b = storage.getStore();
  if (!b) return null;
  const end = b.now();
  let slowest: { name: string; ms: number } | null = null;
  b.stages.forEach((s, i) => {
    const ms = (b.stages[i + 1]?.at ?? end) - s.at;
    if (!slowest || ms > slowest.ms) slowest = { name: s.name, ms };
  });
  const found = slowest as { name: string; ms: number } | null;
  return {
    route: b.label(),
    elapsedMs: end - b.startedAt,
    aborted: b.aborted,
    slowestStage: found ? `${found.name} (${found.ms} ms)` : null,
  };
}
