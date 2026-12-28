import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { runOutsideBudget } from "../config/requestBudget.js";

/**
 * A small cache shared by the serverless instances when Redis is configured, and a per-instance
 * memory cache when it is not. Redis is reached over HTTPS (an Upstash-style REST endpoint), so
 * there is no connection to keep open between invocations.
 *
 * Every Redis call is best effort: a timeout or an error is logged (never with the URL or token)
 * and the caller carries on with the memory copy or by loading from the database.
 */
export const KEY_PREFIX = "commune:v1:";

/** How long one Redis call may take before the request carries on without it. */
const TIMEOUT_MS = 800;

/** The most entries the per-instance memory copy keeps before it drops old ones. */
const MAX_MEMORY_ENTRIES = 5000;

export interface SingleFlight {
  /** Runs `fn` once per key while in flight; concurrent callers share the pending promise. */
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /** Retires any pending execution for `key` so subsequent callers start a fresh execution. */
  invalidate(key: string): void;
  /** Total number of concurrent callers collapsed into an in-flight execution. */
  readonly collapsed: number;
  /** Number of keys currently in flight. */
  readonly size: number;
  /** Clears tracked promises and resets the collapsed counter (intended for tests). */
  clear(): void;
}

/**
 * Collapses concurrent identical async reads within a single process so a cold or expired cache
 * entry does not trigger a burst of duplicate queries. Errors are shared with waiting callers
 * and never cached, and removing the entry on settlement lets subsequent requests retry.
 */
export function createSingleFlight(): SingleFlight {
  const inFlight = new Map<string, Promise<unknown>>();
  let collapsed = 0;

  return {
    get collapsed() {
      return collapsed;
    },
    get size() {
      return inFlight.size;
    },
    clear() {
      inFlight.clear();
      collapsed = 0;
    },
    invalidate(key: string) {
      inFlight.delete(key);
    },
    run<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const existing = inFlight.get(key);
      if (existing) {
        collapsed += 1;
        logger.debug({ key, collapsed }, "Single-flight collapsed duplicate read");
        return existing as Promise<T>;
      }
      const promise = Promise.resolve()
        .then(() => runOutsideBudget(fn))
        .finally(() => {
          if (inFlight.get(key) === promise) inFlight.delete(key);
        });
      inFlight.set(key, promise);
      return promise;
    },
  };
}

const defaultSingleFlight = createSingleFlight();

/** Shares one in-flight execution of `fn` per `key` within this process. */
export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return defaultSingleFlight.run(key, fn);
}

/** Snapshot of in-flight and collapsed read counts for the shared single-flight registry. */
export function getSingleFlightStats(): { collapsed: number; inFlight: number } {
  return { collapsed: defaultSingleFlight.collapsed, inFlight: defaultSingleFlight.size };
}

/** Clears the shared single-flight registry (intended for tests). */
export function clearSingleFlight(): void {
  defaultSingleFlight.clear();
}

export interface Cache {
  /** Whether a shared Redis is in use (otherwise values live in this instance's memory). */
  readonly shared: boolean;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Adds one to a counter, optionally expiring `ttlSeconds` after creation; returns the count. */
  incr(key: string, ttlSeconds?: number): Promise<number>;
  /** Increments a shared Redis counter without falling back to local memory; returns `null` if shared write fails. */
  incrShared?(key: string, ttlSeconds?: number): Promise<number | null>;
  /** The cached value, or the result of `load`, which is then cached. */
  remember<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T>;
}

interface Options {
  url?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface Entry {
  value: string;
  expires: number;
}

export function createCache(options: Options = {}): Cache {
  const { url, token } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  // Only an HTTPS endpoint is used, so the token never travels in clear text.
  const shared = Boolean(url?.startsWith("https://") && token);
  const memory = new Map<string, Entry>();
  const inFlight = createSingleFlight();
  const activeRemember = new Map<string, Set<{ stale: boolean }>>();
  const writeGen = new Map<string, number>();
  let warned = false;

  /** Keeps the memory copy small in a long-running process: expired entries first, then the oldest. */
  const prune = () => {
    if (memory.size <= MAX_MEMORY_ENTRIES) return;
    const t = now();
    for (const [k, v] of memory) if (v.expires <= t) memory.delete(k);
    for (const k of memory.keys()) {
      if (memory.size <= MAX_MEMORY_ENTRIES) break;
      memory.delete(k);
    }
  };

  const fail = (err: unknown) => {
    if (!warned) {
      warned = true;
      logger.warn({ err: String((err as Error)?.name ?? "error") }, "Shared cache unavailable");
    }
  };

  /** Runs one Redis command; throws on any failure so callers can fall back. */
  async function command(args: (string | number)[]): Promise<unknown> {
    const res = await fetchImpl(url!, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`cache status ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error("cache command failed");
    return body.result;
  }

  const readMemory = (key: string): string | null => {
    const hit = memory.get(key);
    if (!hit) return null;
    if (hit.expires <= now()) {
      memory.delete(key);
      return null;
    }
    return hit.value;
  };

  const parse = <T>(raw: unknown): T | null => {
    if (typeof raw !== "string") return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };

  const cache: Cache = {
    shared,

    async get<T>(key: string) {
      const k = KEY_PREFIX + key;
      if (shared) {
        try {
          return parse<T>(await command(["GET", k]));
        } catch (err) {
          fail(err);
        }
      }
      return parse<T>(readMemory(k));
    },

    async set(key, value, ttlSeconds) {
      const k = KEY_PREFIX + key;
      const text = JSON.stringify(value);
      writeGen.set(key, (writeGen.get(key) ?? 0) + 1);
      memory.set(k, { value: text, expires: now() + ttlSeconds * 1000 });
      prune();
      if (shared) {
        try {
          await command(["SET", k, text, "EX", Math.max(1, Math.ceil(ttlSeconds))]);
        } catch (err) {
          fail(err);
        }
      }
    },

    async del(key) {
      inFlight.invalidate(key);
      const active = activeRemember.get(key);
      if (active) {
        for (const token of active) token.stale = true;
      }
      const k = KEY_PREFIX + key;
      memory.delete(k);
      if (shared) {
        try {
          await command(["DEL", k]);
        } catch (err) {
          fail(err);
        }
      }
    },

    async incrShared(key, ttlSeconds) {
      const k = KEY_PREFIX + key;
      if (shared) {
        try {
          const count = Number(await command(["INCR", k]));
          if (count === 1 && ttlSeconds !== undefined) {
            await command(["EXPIRE", k, Math.max(1, Math.ceil(ttlSeconds))]);
          }
          if (Number.isFinite(count)) return count;
        } catch (err) {
          fail(err);
        }
        return null;
      }
      return incrMemory(k, ttlSeconds);
    },

    async incr(key, ttlSeconds) {
      const sharedCount = await cache.incrShared!(key, ttlSeconds);
      if (sharedCount !== null) return sharedCount;
      return incrMemory(KEY_PREFIX + key, ttlSeconds);
    },

    async remember<T>(key: string, ttlSeconds: number, load: () => Promise<T>) {
      const hit = await cache.get<T>(key);
      if (hit !== null) return hit;
      return inFlight.run(key, async () => {
        const token = { stale: false };
        let set = activeRemember.get(key);
        if (!set) {
          set = new Set();
          activeRemember.set(key, set);
        }
        set.add(token);
        try {
          const again = await cache.get<T>(key);
          if (again !== null && !token.stale) return again;
          const value = await load();
          if (!token.stale) {
            const expectedGen = (writeGen.get(key) ?? 0) + 1;
            await cache.set(key, value, ttlSeconds);
            if (token.stale && writeGen.get(key) === expectedGen) {
              const k = KEY_PREFIX + key;
              memory.delete(k);
              if (shared) {
                try {
                  await command(["DEL", k]);
                } catch (err) {
                  fail(err);
                }
              }
            }
          }
          return value;
        } finally {
          set.delete(token);
          if (set.size === 0) activeRemember.delete(key);
        }
      });
    },
  };

  function incrMemory(k: string, ttlSeconds?: number): number {
    const current = Number(readMemory(k) ?? 0) + 1;
    const existing = memory.get(k);
    const expires =
      ttlSeconds === undefined
        ? Number.MAX_SAFE_INTEGER
        : existing && existing.expires > now()
          ? existing.expires
          : now() + ttlSeconds * 1000;
    memory.set(k, { value: String(current), expires });
    return current;
  }

  return cache;
}

/** The cache the app uses: shared when `REDIS_REST_URL` and `REDIS_REST_TOKEN` are set. */
export const cache = createCache({ url: env.REDIS_REST_URL, token: env.REDIS_REST_TOKEN });
