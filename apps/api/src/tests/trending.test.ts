import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { TRENDING_WINDOW_MS, sortTrending, trendingScore } from "../utils/trending.js";

const app = createApp();

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const now = new Date("2026-11-26T10:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);

describe("trendingScore", () => {
  it("counts a comment twice as much as a like", () => {
    const likes = { likeCount: 2, commentCount: 0, createdAt: now };
    const comments = { likeCount: 0, commentCount: 1, createdAt: now };
    expect(trendingScore(likes, now)).toBe(2);
    expect(trendingScore(comments, now)).toBe(2);
  });

  it("decays with age", () => {
    const fresh = { likeCount: 10, commentCount: 0, createdAt: now };
    const old = { likeCount: 10, commentCount: 0, createdAt: hoursAgo(9) };
    expect(trendingScore(fresh, now)).toBe(10);
    expect(trendingScore(old, now)).toBe(1);
  });

  it("treats a future post as brand new", () => {
    const future = { likeCount: 4, commentCount: 0, createdAt: hoursAgo(-1) };
    expect(trendingScore(future, now)).toBe(4);
  });
});

describe("sortTrending", () => {
  it("orders by score, highest first, without changing the input", () => {
    const low = { likeCount: 1, commentCount: 0, createdAt: hoursAgo(1) };
    const high = { likeCount: 2, commentCount: 2, createdAt: hoursAgo(5) };
    const newest = { likeCount: 0, commentCount: 1, createdAt: now };
    const input = [low, high, newest];
    expect(sortTrending(input, now)).toEqual([newest, high, low]);
    expect(input).toEqual([low, high, newest]);
  });
});

function queryChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const step of ["select", "sort", "limit", "populate"]) chain[step] = vi.fn(() => chain);
  chain.lean = () => Promise.resolve(result);
  return chain;
}

describe("GET /api/public/posts/trending", () => {
  const author = { _id: new mongoose.Types.ObjectId(), username: "sam", avatarUrl: null };
  const bannedId = new mongoose.Types.ObjectId();
  const row = (content: string, likeCount: number, commentCount: number, ageHours: number) => ({
    _id: new mongoose.Types.ObjectId(),
    content,
    imageUrl: null,
    author,
    likeCount,
    commentCount,
    createdAt: hoursAgo(ageHours),
  });

  it("orders the last day's free posts by score and excludes suspended authors in the query", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.spyOn(User, "find").mockReturnValue(queryChain([{ _id: bannedId }]) as never);
    const find = vi
      .spyOn(Post, "find")
      .mockReturnValue(queryChain([row("Old hit", 10, 0, 9), row("Fresh", 0, 1, 0)]) as never);
    const res = await request(app).get("/api/public/posts/trending");
    expect(res.status).toBe(200);
    expect(find).toHaveBeenCalledWith({
      priceCents: null,
      createdAt: { $gte: new Date(now.getTime() - TRENDING_WINDOW_MS) },
      author: { $nin: [bannedId] },
    });
    expect(res.body.items.map((p: { content: string }) => p.content)).toEqual(["Fresh", "Old hit"]);
    expect(res.body.nextCursor).toBeNull();
    expect(res.headers["cache-control"]).toMatch(/max-age=60/);
  });

  it("returns an empty page when nothing trended", async () => {
    vi.spyOn(Post, "find").mockReturnValue(queryChain([]) as never);
    const res = await request(app).get("/api/public/posts/trending");
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });

  it("caches the ranked trending list across repeat requests and different limits within the TTL", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const find = vi
      .spyOn(Post, "find")
      .mockReturnValue(queryChain([row("Old hit", 10, 0, 9), row("Fresh", 0, 1, 0)]) as never);

    const first = await request(app).get("/api/public/posts/trending?limit=10");
    const second = await request(app).get("/api/public/posts/trending?limit=1");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(find).toHaveBeenCalledTimes(1);
    expect(first.body.items.map((p: { content: string }) => p.content)).toEqual([
      "Fresh",
      "Old hit",
    ]);
    expect(second.body.items).toEqual([first.body.items[0]]);
    expect(second.headers["cache-control"]).toMatch(/max-age=60/);

    // Once the TTL expires, the next request refreshes from the database.
    vi.setSystemTime(new Date(now.getTime() + 61_000));
    const afterExpiry = await request(app).get("/api/public/posts/trending?limit=10");
    expect(afterExpiry.status).toBe(200);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failed database query", async () => {
    const failingChain: Record<string, unknown> = {};
    for (const step of ["sort", "limit", "populate"]) failingChain[step] = () => failingChain;
    failingChain.lean = () => Promise.reject(new Error("db down"));

    const find = vi
      .spyOn(Post, "find")
      .mockReturnValueOnce(failingChain as never)
      .mockReturnValueOnce(queryChain([row("Recovered", 5, 0, 1)]) as never);

    const failed = await request(app).get("/api/public/posts/trending");
    expect(failed.status).toBe(500);

    const recovered = await request(app).get("/api/public/posts/trending");
    expect(recovered.status).toBe(200);
    expect(recovered.body.items.map((p: { content: string }) => p.content)).toEqual(["Recovered"]);
    expect(find).toHaveBeenCalledTimes(2);
  });
});
