import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { clearPublicFeedCache } from "../controllers/publicController.js";
import { Post } from "../models/Post.js";
import { cache } from "../services/cache.js";

const app = createApp();

afterEach(async () => {
  await clearPublicFeedCache();
  vi.restoreAllMocks();
});

function queryChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const step of ["sort", "limit", "populate"]) chain[step] = vi.fn(() => chain);
  chain.lean = () => Promise.resolve(result);
  return chain;
}

function trackCompletedCacheGets() {
  const origGet = cache.get.bind(cache);
  let completed = 0;
  vi.spyOn(cache, "get").mockImplementation(async (key) => {
    const value = await origGet(key);
    completed += 1;
    return value;
  });
  return () => completed;
}

async function waitForAllCallersInFlight(
  expectedCallers: number,
  getCompletedGets: () => number,
  findSpy: { mock: { calls: unknown[] } },
) {
  await vi.waitFor(() => {
    expect(findSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    // N initial cache.get lookups + 1 leader double-check inside the flight
    expect(getCompletedGets()).toBeGreaterThanOrEqual(expectedCallers + 1);
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("GET /api/public/posts", () => {
  const author = { _id: new mongoose.Types.ObjectId(), username: "sam", avatarUrl: null };
  const row = (content: string) => ({
    _id: new mongoose.Types.ObjectId(),
    content,
    imageUrl: null,
    author,
    likeCount: 2,
    commentCount: 1,
    createdAt: new Date(),
  });

  it("works without logging in and asks only for free posts", async () => {
    const find = vi.spyOn(Post, "find").mockReturnValue(queryChain([row("Hello")]) as never);
    const res = await request(app).get("/api/public/posts");
    expect(res.status).toBe(200);
    expect(find).toHaveBeenCalledWith({ priceCents: null });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ content: "Hello", likedByMe: false, locked: false });
    expect(res.body.nextCursor).toBeNull();
    expect(res.headers["cache-control"]).toMatch(/public/);
  });

  it("paginates with a cursor", async () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(`p${i}`));
    vi.spyOn(Post, "find").mockReturnValue(queryChain(rows) as never);
    const res = await request(app).get("/api/public/posts?limit=2");
    expect(res.body.items).toHaveLength(2);
    expect(res.body.nextCursor).toBe(rows[1]!._id.toString());
  });

  it("rejects a bad cursor", async () => {
    const res = await request(app).get("/api/public/posts?cursor=nope");
    expect(res.status).toBe(400);
  });

  it("caches the first page by limit within the TTL and never caches deeper pages", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-11-26T10:00:00Z");
    vi.setSystemTime(t0);
    const find = vi
      .spyOn(Post, "find")
      .mockReturnValue(queryChain([row("First"), row("Second")]) as never);

    const first = await request(app).get("/api/public/posts?limit=10");
    const repeat = await request(app).get("/api/public/posts?limit=10");
    expect(first.status).toBe(200);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(first.body);
    expect(find).toHaveBeenCalledTimes(1);

    // Different limit uses its own cache key; after TTL expires, same key reloads.
    const otherLimit = await request(app).get("/api/public/posts?limit=1");
    expect(otherLimit.status).toBe(200);
    expect(otherLimit.body.items).toHaveLength(1);
    expect(find).toHaveBeenCalledTimes(2);

    vi.setSystemTime(new Date(t0.getTime() + 61_000));
    const afterExpiry = await request(app).get("/api/public/posts?limit=10");
    expect(afterExpiry.status).toBe(200);
    expect(find).toHaveBeenCalledTimes(3);

    // A page behind a cursor is read from the database every time, so cursors cannot fill the cache.
    const cursor = "507f1f77bcf86cd799439011";
    await request(app).get(`/api/public/posts?cursor=${cursor}`);
    await request(app).get(`/api/public/posts?cursor=${cursor}`);
    expect(find).toHaveBeenCalledTimes(5);
    vi.useRealTimers();
  });

  it("collapses ten concurrent identical requests into one database query", async () => {
    const getCompletedGets = trackCompletedCacheGets();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const find = vi.spyOn(Post, "find").mockImplementation(() => {
      const chain: Record<string, unknown> = {};
      for (const step of ["sort", "limit", "populate"]) chain[step] = vi.fn(() => chain);
      chain.lean = async () => {
        await gate;
        return [row("Shared")];
      };
      return chain as never;
    });

    const pending = Array.from({ length: 10 }, () =>
      request(app)
        .get("/api/public/posts?limit=5")
        .then((res) => res),
    );
    await waitForAllCallersInFlight(10, getCompletedGets, find);
    release();

    const responses = await Promise.all(pending);
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body.items[0].content).toBe("Shared");
    }
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("shares an in-flight failure without caching it for the next request", async () => {
    const getCompletedGets = trackCompletedCacheGets();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const find = vi.spyOn(Post, "find").mockImplementation(() => {
      calls += 1;
      const attempt = calls;
      const chain: Record<string, unknown> = {};
      for (const step of ["sort", "limit", "populate"]) chain[step] = vi.fn(() => chain);
      chain.lean = async () => {
        if (attempt === 1) {
          await gate;
          throw new Error("db timeout");
        }
        return [row("Recovered")];
      };
      return chain as never;
    });

    const pending = Array.from({ length: 3 }, () =>
      request(app)
        .get("/api/public/posts?limit=6")
        .then((res) => res),
    );
    await waitForAllCallersInFlight(3, getCompletedGets, find);
    release();

    const failed = await Promise.all(pending);
    for (const res of failed) {
      expect(res.status).toBe(500);
    }
    expect(find).toHaveBeenCalledTimes(1);

    const retry = await request(app).get("/api/public/posts?limit=6");
    expect(retry.status).toBe(200);
    expect(retry.body.items[0].content).toBe("Recovered");
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("collapses concurrent trending requests into one database query", async () => {
    const getCompletedGets = trackCompletedCacheGets();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const find = vi.spyOn(Post, "find").mockImplementation(() => {
      const chain: Record<string, unknown> = {};
      for (const step of ["sort", "limit", "populate"]) chain[step] = vi.fn(() => chain);
      chain.lean = async () => {
        await gate;
        return [row("Trending")];
      };
      return chain as never;
    });

    const pending = Array.from({ length: 5 }, () =>
      request(app)
        .get("/api/public/posts/trending?limit=5")
        .then((res) => res),
    );
    await waitForAllCallersInFlight(5, getCompletedGets, find);
    release();

    const responses = await Promise.all(pending);
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body.items[0].content).toBe("Trending");
    }
    expect(find).toHaveBeenCalledTimes(1);
  });
});
