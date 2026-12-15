import { describe, expect, it, vi } from "vitest";
import { KEY_PREFIX, createCache } from "../services/cache.js";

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
