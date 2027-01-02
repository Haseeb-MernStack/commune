import { describe, expect, it, vi } from "vitest";
import { isAborted, markAborted, remainingMs, runWithBudget } from "../config/requestBudget.js";
import {
  KEY_PREFIX,
  clearSingleFlight,
  createCache,
  createSingleFlight,
  getSingleFlightStats,
  singleFlight,
} from "../services/cache.js";

const URL = "https://redis.example.test";

/** A fake Redis endpoint that answers GET, SET, DEL, INCR and EXPIRE from a Map. */
function fakeRedis() {
  const data = new Map<string, string>();
  const calls: unknown[][] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const args = JSON.parse(String(init?.body)) as string[];
    calls.push(args);
    const [cmd, key] = args as [string, string];
    let result: unknown = "OK";
    if (cmd === "GET") result = data.get(key) ?? null;
    else if (cmd === "SET") data.set(key, args[2]!);
    else if (cmd === "DEL") result = data.delete(key) ? 1 : 0;
    else if (cmd === "INCR") {
      const next = Number(data.get(key) ?? 0) + 1;
      data.set(key, String(next));
      result = next;
    } else if (cmd === "EXPIRE") result = 1;
    return new Response(JSON.stringify({ result }), { status: 200 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, data };
}

describe("cache without Redis", () => {
  it("keeps values in memory until they expire", async () => {
    let t = 1_000;
    const cache = createCache({ now: () => t });
    expect(cache.shared).toBe(false);
    await cache.set("a", { n: 1 }, 10);
    expect(await cache.get("a")).toEqual({ n: 1 });
    t += 10_001;
    expect(await cache.get("a")).toBeNull();
  });

  it("remember loads once and then serves the stored value", async () => {
    const cache = createCache();
    const load = vi.fn().mockResolvedValue(["x"]);
    expect(await cache.remember("k", 60, load)).toEqual(["x"]);
    expect(await cache.remember("k", 60, load)).toEqual(["x"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("deletes a value and counts with incr", async () => {
    const cache = createCache();
    await cache.set("d", 1, 60);
    await cache.del("d");
    expect(await cache.get("d")).toBeNull();
    expect(await cache.incr("c", 60)).toBe(1);
    expect(await cache.incr("c", 60)).toBe(2);
  });

  it("is not shared when the address is not HTTPS", () => {
    expect(createCache({ url: "http://redis.example.test", token: "t" }).shared).toBe(false);
    expect(createCache({ url: URL }).shared).toBe(false);
  });
});

describe("cache with Redis", () => {
  it("stores and reads through the endpoint with the token and a prefixed key", async () => {
    const redis = fakeRedis();
    const cache = createCache({ url: URL, token: "secret", fetchImpl: redis.fetchImpl });
    expect(cache.shared).toBe(true);
    await cache.set("news:world", [1, 2], 600);
    expect(await cache.get("news:world")).toEqual([1, 2]);
    expect(redis.calls[0]).toEqual(["SET", `${KEY_PREFIX}news:world`, "[1,2]", "EX", 600]);
    const init = vi.mocked(redis.fetchImpl).mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
  });

  it("sets the expiry only when a counter is created", async () => {
    const redis = fakeRedis();
    const cache = createCache({ url: URL, token: "t", fetchImpl: redis.fetchImpl });
    expect(await cache.incr("hits", 30)).toBe(1);
    expect(await cache.incr("hits", 30)).toBe(2);
    expect(redis.calls.filter((c) => c[0] === "EXPIRE")).toHaveLength(1);
  });

  it("falls back to memory and the loader when Redis fails, and never throws", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error("network down")) as unknown as typeof fetch;
    const cache = createCache({ url: URL, token: "t", fetchImpl });
    await cache.set("k", "v", 60);
    expect(await cache.get("k")).toBe("v");
    expect(await cache.incr("n", 60)).toBe(1);
    const load = vi.fn().mockResolvedValue("fresh");
    expect(await cache.remember("other", 60, load)).toBe("fresh");
    await cache.del("k");
  });

  it("treats an error response or a bad status as a failure", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("nope", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "WRONGTYPE" }), { status: 200 }))
      .mockResolvedValue(new Response(JSON.stringify({ result: "not json" }), { status: 200 }));
    const cache = createCache({
      url: URL,
      token: "t",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(await cache.get("a")).toBeNull();
    expect(await cache.get("b")).toBeNull();
    expect(await cache.get("c")).toBeNull();
  });
});

describe("memory limit", () => {
  it("drops expired entries and then the oldest ones past the limit", async () => {
    let t = 0;
    const cache = createCache({ now: () => t });
    await cache.set("old", 1, 1);
    t = 5_000; // "old" has expired by now
    await cache.set("keep", 1, 3600);
    for (let i = 0; i < 5000; i++) await cache.set(`k${i}`, i, 3600);
    expect(await cache.get("old")).toBeNull();
    // The oldest live entry is dropped to stay at the limit; the newest survive.
    expect(await cache.get("keep")).toBeNull();
    expect(await cache.get("k4999")).toBe(4999);
  });
});

describe("singleFlight", () => {
  it("shares one execution across ten concurrent callers and cleans up", async () => {
    const sf = createSingleFlight();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load = vi.fn(async () => {
      await gate;
      return { ok: true };
    });

    const pending = Array.from({ length: 10 }, () => sf.run("posts:head", load));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    expect(sf.size).toBe(1);
    expect(sf.collapsed).toBe(9);
    release();

    const results = await Promise.all(pending);
    for (const r of results) expect(r).toEqual({ ok: true });
    expect(load).toHaveBeenCalledTimes(1);
    expect(sf.size).toBe(0);

    // Subsequent call after settlement runs a fresh load.
    await sf.run("posts:head", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares failures without remembering them and keeps different keys separate", async () => {
    const sf = createSingleFlight();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let failNext = true;
    const flaky = vi.fn(async () => {
      await gate;
      if (failNext) throw new Error("boom");
      return "ok";
    });
    const other = vi.fn(async () => "other");

    const p1 = sf.run("k1", flaky);
    const p2 = sf.run("k1", flaky);
    const pOther = sf.run("k2", other);
    await vi.waitFor(() => expect(flaky).toHaveBeenCalledTimes(1));
    expect(await pOther).toBe("other");
    expect(other).toHaveBeenCalledTimes(1);

    release();
    await expect(p1).rejects.toThrow("boom");
    await expect(p2).rejects.toThrow("boom");
    expect(sf.size).toBe(0);

    failNext = false;
    expect(await sf.run("k1", flaky)).toBe("ok");
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it("does not cancel remaining callers when one caller stops waiting", async () => {
    clearSingleFlight();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load = vi.fn(async () => {
      await gate;
      return "done";
    });

    const caller1 = Promise.race([
      singleFlight("abort-test", load),
      Promise.reject(new Error("caller1 aborted")),
    ]);
    const caller2 = singleFlight("abort-test", load);
    await expect(caller1).rejects.toThrow("caller1 aborted");
    expect(getSingleFlightStats().collapsed).toBeGreaterThanOrEqual(1);

    release();
    expect(await caller2).toBe("done");
    clearSingleFlight();
  });

  it("collapses concurrent cache.remember misses into a single load", async () => {
    const cache = createCache();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load = vi.fn(async () => {
      await gate;
      return ["fresh"];
    });

    const calls = Array.from({ length: 5 }, () => cache.remember("shared-key", 60, load));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    release();

    const results = await Promise.all(calls);
    for (const r of results) expect(r).toEqual(["fresh"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("runs shared flight work detached from the initiating request budget", async () => {
    clearSingleFlight();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let abortedInsideFlight = true;
    let remainingInsideFlight = 0;

    const flightPromise = runWithBudget(
      8000,
      () => "GET /api/share/post/1",
      () => {
        const p = singleFlight("detached-budget", async () => {
          await gate;
          abortedInsideFlight = isAborted();
          remainingInsideFlight = remainingMs();
          return "ok";
        });
        markAborted();
        return p;
      },
    );

    release();
    expect(await flightPromise).toBe("ok");
    expect(abortedInsideFlight).toBe(false);
    expect(remainingInsideFlight).toBe(Infinity);
    clearSingleFlight();
  });

  it("retires an invalidated remember flight so stale results neither join nor populate cache", async () => {
    const cache = createCache();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const load = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        await firstGate;
        return "stale";
      }
      return "fresh";
    });

    const first = cache.remember("suggestions:u1", 60, load);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    await cache.del("suggestions:u1");

    const second = await cache.remember("suggestions:u1", 60, load);
    expect(second).toBe("fresh");
    expect(load).toHaveBeenCalledTimes(2);

    releaseFirst();
    expect(await first).toBe("stale");
    expect(await cache.get("suggestions:u1")).toBe("fresh");
  });

  it("re-deletes the key when del runs while remember's cache.set is pending", async () => {
    let releaseSet!: () => void;
    const setGate = new Promise<void>((resolve) => {
      releaseSet = resolve;
    });
    const data = new Map<string, string>();
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const args = JSON.parse(String(init?.body)) as string[];
      const [cmd, key] = args as [string, string];
      if (cmd === "GET") return new Response(JSON.stringify({ result: data.get(key) ?? null }));
      if (cmd === "SET") {
        await setGate;
        data.set(key, args[2]!);
        return new Response(JSON.stringify({ result: "OK" }));
      }
      if (cmd === "DEL") {
        const deleted = data.delete(key) ? 1 : 0;
        return new Response(JSON.stringify({ result: deleted }));
      }
      return new Response(JSON.stringify({ result: 1 }));
    });
    const cache = createCache({
      url: URL,
      token: "t",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const flight = cache.remember("public:posts:trending", 60, async () => ["pre-ban-post"]);
    await vi.waitFor(() =>
      expect(fetchImpl.mock.calls.some((c) => String(c[1]?.body).includes('"SET"'))).toBe(true),
    );

    await cache.del("public:posts:trending");
    releaseSet();
    await flight;

    expect(await cache.get("public:posts:trending")).toBeNull();
  });

  it("omits EXPIRE when ttlSeconds is omitted and returns null from incrShared on Redis error", async () => {
    const redis = fakeRedis();
    const cache = createCache({ url: URL, token: "t", fetchImpl: redis.fetchImpl });
    expect(await cache.incrShared!("banned:authors:gen")).toBe(1);
    expect(redis.calls.filter((c) => c[0] === "EXPIRE")).toHaveLength(0);

    const failingFetch = vi
      .fn()
      .mockRejectedValue(new Error("redis read-only")) as unknown as typeof fetch;
    const degraded = createCache({ url: URL, token: "t", fetchImpl: failingFetch });
    expect(await degraded.incrShared!("banned:authors:gen")).toBeNull();
  });
});
