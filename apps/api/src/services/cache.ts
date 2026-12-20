import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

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

export interface Cache {
  /** Whether a shared Redis is in use (otherwise values live in this instance's memory). */
  readonly shared: boolean;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Adds one to a counter that expires `ttlSeconds` after it was first created; returns the count. */
  incr(key: string, ttlSeconds: number): Promise<number>;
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

    async incr(key, ttlSeconds) {
      const k = KEY_PREFIX + key;
      if (shared) {
        try {
          const count = Number(await command(["INCR", k]));
          if (count === 1) await command(["EXPIRE", k, Math.max(1, Math.ceil(ttlSeconds))]);
          if (Number.isFinite(count)) return count;
        } catch (err) {
          fail(err);
        }
      }
      const current = Number(readMemory(k) ?? 0) + 1;
      const existing = memory.get(k);
      memory.set(k, {
        value: String(current),
        expires:
          existing && existing.expires > now() ? existing.expires : now() + ttlSeconds * 1000,
      });
      return current;
    },

    async remember<T>(key: string, ttlSeconds: number, load: () => Promise<T>) {
      const hit = await cache.get<T>(key);
      if (hit !== null) return hit;
      const value = await load();
      await cache.set(key, value, ttlSeconds);
      return value;
    },
  };
  return cache;
}

/** The cache the app uses: shared when `REDIS_REST_URL` and `REDIS_REST_TOKEN` are set. */
export const cache = createCache({ url: env.REDIS_REST_URL, token: env.REDIS_REST_TOKEN });
