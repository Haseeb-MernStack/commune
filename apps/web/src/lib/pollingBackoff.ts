import { onlineManager, type Query } from "@tanstack/react-query";
import { isRealtimeConnected } from "./realtime";

export interface PollingBackoffOptions<TData = unknown> {
  /** Base interval (ms) when realtime is disconnected and data is changing or freshly reset. */
  baseMs: number;
  /** Maximum interval (ms) after consecutive polls with no new data. */
  maxMs: number;
  /** Fixed interval (ms) when the realtime connection is up. */
  connectedMs: number;
  /** Multiplier applied per unchanged poll (default: 2). */
  factor?: number;
  /** Extracts a comparable value from query data to detect changes. */
  fingerprint?: (data: TData | undefined) => unknown;
  /** Override for realtime connection check (defaults to `isRealtimeConnected`). */
  isConnected?: () => boolean;
}

export type PollingQueryLike<TData = unknown> = Pick<
  Query<TData, Error, TData, readonly unknown[]>,
  "queryHash" | "state"
>;

export interface PollingBackoff<TData = unknown> {
  /** Computes the next TanStack Query `refetchInterval` (or `false` when offline). */
  interval: (query?: PollingQueryLike<TData>) => number | false;
  /** Resets backoff to `baseMs` for one query hash or all tracked queries. */
  reset: (queryHash?: string) => void;
}

interface PollState {
  unchangedPolls: number;
  lastUpdatedAt: number;
  hasBaseline: boolean;
  lastFingerprint: unknown;
}

const resetListeners = new Set<() => void>();
let globalListenersInstalled = false;

function ensureGlobalResetListeners(): void {
  if (globalListenersInstalled) return;
  globalListenersInstalled = true;

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        resetListeners.forEach((reset) => reset());
      }
    });
  }

  onlineManager.subscribe((isOnline) => {
    if (isOnline) {
      resetListeners.forEach((reset) => reset());
    }
  });
}

/**
 * Creates a per-query polling backoff controller for TanStack Query's `refetchInterval`.
 *
 * - Returns `false` while `onlineManager` reports offline so polling stops completely.
 * - Returns `connectedMs` unchanged while realtime is connected.
 * - Doubles (by `factor`) from `baseMs` up to `maxMs` on consecutive unchanged polls, and resets
 *   on new data, explicit `reset()` calls (user actions), tab visibility, or reconnect.
 */
export function createPollingBackoff<TData = unknown>({
  baseMs,
  maxMs,
  connectedMs,
  factor = 2,
  fingerprint,
  isConnected = isRealtimeConnected,
}: PollingBackoffOptions<TData>): PollingBackoff<TData> {
  ensureGlobalResetListeners();
  const states = new Map<string, PollState>();

  const reset = (queryHash?: string): void => {
    if (queryHash !== undefined) {
      const entry = states.get(queryHash);
      if (entry) entry.unchangedPolls = 0;
      return;
    }
    for (const entry of states.values()) {
      entry.unchangedPolls = 0;
    }
  };

  resetListeners.add(() => reset());

  const interval = (query?: PollingQueryLike<TData>): number | false => {
    if (!onlineManager.isOnline()) return false;

    const key = query?.queryHash ?? "default";
    if (isConnected()) {
      states.delete(key);
      return connectedMs;
    }

    let state = states.get(key);
    if (!state) {
      state = {
        unchangedPolls: 0,
        lastUpdatedAt: 0,
        hasBaseline: false,
        lastFingerprint: undefined,
      };
      states.set(key, state);
    }

    const updatedAt = query?.state.dataUpdatedAt ?? 0;
    if (query && updatedAt > 0 && updatedAt !== state.lastUpdatedAt) {
      state.lastUpdatedAt = updatedAt;
      const nextFp = fingerprint ? fingerprint(query.state.data) : query.state.data;
      if (!state.hasBaseline) {
        state.hasBaseline = true;
        state.lastFingerprint = nextFp;
        state.unchangedPolls = 0;
      } else if (Object.is(nextFp, state.lastFingerprint)) {
        state.unchangedPolls += 1;
      } else {
        state.lastFingerprint = nextFp;
        state.unchangedPolls = 0;
      }
    }

    return Math.min(maxMs, baseMs * factor ** state.unchangedPolls);
  };

  return { interval, reset };
}
