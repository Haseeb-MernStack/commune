import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  get: vi.fn(),
  set: vi.fn(),
}));

vi.mock("../services/cache.js", () => ({
  cache: {
    shared: true,
    get: shared.get,
    set: shared.set,
  },
}));

import { NewsCache } from "../models/NewsCache.js";
import { clearNewsCache, getNews } from "../services/newsService.js";

const item = {
  id: "a",
  title: "Markets rally",
  url: "https://example.com/a",
  source: "BBC News",
  publishedAt: "2026-10-26T10:00:00.000Z",
};
const RSS = `<?xml version="1.0"?><rss><channel><item><title>Fresh story</title><link>https://example.com/fresh</link><pubDate>Mon, 26 Oct 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
const feeds = () => vi.fn().mockImplementation(async () => new Response(RSS, { status: 200 }));

beforeEach(() => {
  clearNewsCache();
  shared.store.clear();
  shared.get.mockReset().mockImplementation(async (k: string) => shared.store.get(k) ?? null);
  shared.set.mockReset().mockImplementation(async (k: string, v: unknown) => {
    shared.store.set(k, v);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (mongoose.connection as unknown as { readyState?: number }).readyState;
});

describe("news shared copy in Redis", () => {
  it("serves a fresh copy from Redis without touching the feeds or the database", async () => {
    shared.store.set("news:top", { items: [item], at: Date.now() - 60_000 });
    const find = vi.spyOn(NewsCache, "findOne");
    const fetchMock = feeds();
    vi.stubGlobal("fetch", fetchMock);

    expect(await getNews("top")).toEqual([item]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });

  it("writes a refreshed copy to Redis, and not to the database", async () => {
    Object.defineProperty(mongoose.connection, "readyState", { get: () => 1, configurable: true });
    vi.spyOn(NewsCache, "findOne").mockReturnValue({ lean: async () => null } as never);
    const update = vi.spyOn(NewsCache, "updateOne").mockResolvedValue({} as never);
    vi.stubGlobal("fetch", feeds());

    const items = await getNews("top");

    expect(items.length).toBeGreaterThan(0);
    expect(shared.set).toHaveBeenCalledWith(
      "news:top",
      expect.objectContaining({ items: expect.any(Array), at: expect.any(Number) }),
      6 * 60 * 60,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("uses the older database copy when Redis has nothing", async () => {
    Object.defineProperty(mongoose.connection, "readyState", { get: () => 1, configurable: true });
    vi.spyOn(NewsCache, "findOne").mockReturnValue({
      lean: async () => ({ items: [item], fetchedAt: new Date(Date.now() - 60_000) }),
    } as never);
    const fetchMock = feeds();
    vi.stubGlobal("fetch", fetchMock);

    expect(await getNews("top")).toEqual([item]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a malformed value in Redis and loads fresh headlines", async () => {
    shared.store.set("news:top", { items: "oops" });
    vi.stubGlobal("fetch", feeds());

    expect((await getNews("top")).length).toBeGreaterThan(0);
  });
});
