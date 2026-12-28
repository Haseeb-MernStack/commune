import type { Request } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({
  on: true,
  nowMs: 1_000_000,
  store: new Map<string, { value: unknown; expiresAt: number }>(),
  setCalls: [] as Array<{ key: string; ttlSeconds: number }>,
  delCalls: [] as string[],
}));

vi.mock("../services/cache.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/cache.js")>();
  return {
    ...actual,
    cache: {
      get shared() {
        return shared.on;
      },
      async get<T>(key: string): Promise<T | null> {
        const hit = shared.store.get(key);
        if (!hit) return null;
        if (hit.expiresAt <= shared.nowMs) {
          shared.store.delete(key);
          return null;
        }
        return JSON.parse(JSON.stringify(hit.value)) as T;
      },
      async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
        shared.setCalls.push({ key, ttlSeconds });
        shared.store.set(key, {
          value: JSON.parse(JSON.stringify(value)),
          expiresAt: shared.nowMs + ttlSeconds * 1000,
        });
      },
      async del(key: string): Promise<void> {
        shared.delCalls.push(key);
        shared.store.delete(key);
      },
      async incr(): Promise<number> {
        return 1;
      },
      async remember<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
        const existing = await this.get<T>(key);
        if (existing !== null) return existing;
        const fresh = await loader();
        await this.set(key, fresh, ttlSeconds);
        return fresh;
      },
    },
  };
});

import { createApp } from "../app.js";
import { runWithBudget } from "../config/requestBudget.js";
import { Block } from "../models/Block.js";
import { Bookmark } from "../models/Bookmark.js";
import { Conversation } from "../models/Conversation.js";
import { Follow } from "../models/Follow.js";
import { Like } from "../models/Like.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { User } from "../models/User.js";
import { blockedByMeIds, hiddenAuthorIds, invalidateBlocks } from "../services/blockService.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = "507f1f77bcf86cd799439011";
const SAM = oid();
const token = signAccessToken(ME);
const auth = { Authorization: `Bearer ${token}` };

function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate", "collation"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

function stubFeedAndSearch() {
  vi.spyOn(Post, "find").mockImplementation((() => chain([])) as never);
  vi.spyOn(Post, "aggregate").mockResolvedValue([] as never);
  vi.spyOn(Post, "populate").mockImplementation(((rows: unknown) =>
    Promise.resolve(rows)) as never);
  vi.spyOn(Like, "find").mockImplementation((() => chain([])) as never);
  vi.spyOn(Bookmark, "find").mockImplementation((() => chain([])) as never);
  vi.spyOn(Purchase, "find").mockImplementation((() => chain([])) as never);
}

beforeEach(() => {
  shared.on = true;
  shared.nowMs = 1_000_000;
  shared.store.clear();
  shared.setCalls.length = 0;
  shared.delCalls.length = 0;
  mockUser({ role: "user", banned: false });
});

afterEach(() => vi.restoreAllMocks());

describe("blockService request deduplication and short cache", () => {
  it("queries at most once per request via the request object even when shared cache is off", async () => {
    shared.on = false;
    const find = vi
      .spyOn(Block, "find")
      .mockImplementation(((filter: Record<string, unknown>) =>
        chain(filter.kind === "block" ? [{ blocked: SAM }] : [{ blocked: SAM }])) as never);
    const req = {} as Request;

    const [h1, h2] = await Promise.all([hiddenAuthorIds(ME, req), hiddenAuthorIds(ME, req)]);
    const h3 = await hiddenAuthorIds(ME, req);
    const b1 = await blockedByMeIds(ME, req);
    const b2 = await blockedByMeIds(ME, req);

    expect(h1.map(String)).toEqual([SAM.toString()]);
    expect(h2.map(String)).toEqual([SAM.toString()]);
    expect(h3.map(String)).toEqual([SAM.toString()]);
    expect(b1.map(String)).toEqual([SAM.toString()]);
    expect(b2.map(String)).toEqual([SAM.toString()]);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("queries at most once inside a requestBudget context even without passing req", async () => {
    shared.on = false;
    const find = vi
      .spyOn(Block, "find")
      .mockImplementation((() => chain([{ blocked: SAM }])) as never);

    await runWithBudget(
      5000,
      () => "GET /test",
      async () => {
        await hiddenAuthorIds(ME);
        await hiddenAuthorIds(ME);
      },
    );

    expect(find).toHaveBeenCalledTimes(1);
  });

  it("shares the request cache when a nested helper omits req, and does not cache failures", async () => {
    shared.on = false;
    const req = {} as Request;
    const find = vi
      .spyOn(Block, "find")
      .mockImplementationOnce((() => ({
        select: () => ({ lean: () => Promise.reject(new Error("transient db error")) }),
      })) as never)
      .mockImplementation((() => chain([{ blocked: SAM }])) as never);

    await runWithBudget(
      5000,
      () => "GET /nested",
      async () => {
        await expect(hiddenAuthorIds(ME, req)).rejects.toThrow("transient db error");
        const first = await hiddenAuthorIds(ME, req);
        const nested = await hiddenAuthorIds(ME);
        expect(first.map(String)).toEqual([SAM.toString()]);
        expect(nested.map(String)).toEqual([SAM.toString()]);
      },
    );

    expect(find).toHaveBeenCalledTimes(2);
  });

  it("shares a 30s cached list across GET /api/posts and GET /api/search/posts and preserves ObjectIds", async () => {
    stubFeedAndSearch();
    const blockFind = vi
      .spyOn(Block, "find")
      .mockImplementation((() => chain([{ blocked: SAM }])) as never);

    const postsRes = await request(app).get("/api/posts").set(auth);
    const searchRes = await request(app).get("/api/search/posts?q=hello").set(auth);

    expect(postsRes.status).toBe(200);
    expect(searchRes.status).toBe(200);
    expect(blockFind).toHaveBeenCalledTimes(1);
    expect(shared.setCalls[0]?.ttlSeconds).toBe(30);

    const aggregatePipeline = vi.mocked(Post.aggregate).mock.calls[0]![0] as Array<{
      $match?: { author?: { $nin?: unknown[] } };
    }>;
    const nin = aggregatePipeline[0]?.$match?.author?.$nin ?? [];
    expect(nin).toHaveLength(1);
    expect(nin[0]).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(String(nin[0])).toBe(SAM.toString());

    // After 30 seconds the cached list expires and is loaded fresh once.
    shared.nowMs += 30_000;
    await request(app).get("/api/posts").set(auth);
    expect(blockFind).toHaveBeenCalledTimes(2);
  });

  it("does not cache across requests when shared cache is disabled", async () => {
    shared.on = false;
    stubFeedAndSearch();
    const blockFind = vi.spyOn(Block, "find").mockImplementation((() => chain([])) as never);

    await request(app).get("/api/posts").set(auth);
    await request(app).get("/api/search/posts?q=hello").set(auth);

    expect(blockFind).toHaveBeenCalledTimes(2);
  });

  it("clears both hidden and blocked caches immediately on block, mute, and unblock", async () => {
    stubFeedAndSearch();
    let hidden: mongoose.Types.ObjectId[] = [];
    let blocked: mongoose.Types.ObjectId[] = [];

    const blockFind = vi
      .spyOn(Block, "find")
      .mockImplementation(((filter: Record<string, unknown>) =>
        chain(
          (filter.kind === "block" ? blocked : hidden).map((id) => ({ blocked: id })),
        )) as never);
    vi.spyOn(User, "findOne").mockReturnValue({
      collation: () => chain({ _id: SAM, username: "sam", banned: false }),
    } as never);
    vi.spyOn(Block, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(Block, "deleteOne").mockResolvedValue({} as never);
    vi.spyOn(Follow, "deleteMany").mockResolvedValue({} as never);
    vi.spyOn(Conversation, "find").mockReturnValue(
      chain([{ _id: oid(), participants: [new mongoose.Types.ObjectId(ME), SAM], unread: {} }]),
    );
    vi.spyOn(User, "find").mockImplementation(((filter: Record<string, unknown>) =>
      chain(
        filter.banned === true ? [] : [{ _id: SAM, username: "sam", bio: "", avatarUrl: null }],
      )) as never);

    // Warm both caches while empty.
    await request(app).get("/api/posts").set(auth);
    await request(app).get("/api/messages").set(auth);
    expect(blockFind).toHaveBeenCalledTimes(2);

    // Block sam: the next feed and conversation list must hide sam right away.
    hidden = [SAM];
    blocked = [SAM];
    expect(
      (await request(app).put("/api/users/sam/block").set(auth).send({ kind: "block" })).status,
    ).toBe(204);

    vi.mocked(Post.find).mockClear();
    await request(app).get("/api/posts").set(auth);
    expect(vi.mocked(Post.find).mock.calls[0]?.[0]).toEqual({ author: { $nin: [SAM] } });

    const msgsAfterBlock = await request(app).get("/api/messages").set(auth);
    expect(msgsAfterBlock.status).toBe(200);
    expect(msgsAfterBlock.body).toEqual([]);
    expect(blockFind).toHaveBeenCalledTimes(4);

    // Unblock sam: the next feed must stop filtering sam right away.
    hidden = [];
    blocked = [];
    expect((await request(app).delete("/api/users/sam/block").set(auth)).status).toBe(204);

    vi.mocked(Post.find).mockClear();
    await request(app).get("/api/posts").set(auth);
    expect(vi.mocked(Post.find).mock.calls[0]?.[0]).toEqual({});

    // Mute sam: the next feed must hide sam right away.
    hidden = [SAM];
    expect(
      (await request(app).put("/api/users/sam/block").set(auth).send({ kind: "mute" })).status,
    ).toBe(204);

    vi.mocked(Post.find).mockClear();
    await request(app).get("/api/posts").set(auth);
    expect(vi.mocked(Post.find).mock.calls[0]?.[0]).toEqual({ author: { $nin: [SAM] } });

    await invalidateBlocks(ME);
    expect(shared.delCalls).toContain(`blocks:hidden:${ME}`);
    expect(shared.delCalls).toContain(`blocks:blocked:${ME}`);
  });

  it("does not write stale results into shared cache when invalidation runs mid-load", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(Block, "find").mockImplementation((() => ({
      select: () => ({
        lean: async () => {
          await gate;
          return [];
        },
      }),
    })) as never);

    const inflight = hiddenAuthorIds(ME);
    await invalidateBlocks(ME);
    release();
    expect(await inflight).toEqual([]);
    expect(shared.setCalls).toEqual([]);
  });

  it("re-deletes the shared cache key if invalidation occurs while cache.set is in flight", async () => {
    let releaseSet!: () => void;
    const setGate = new Promise<void>((resolve) => {
      releaseSet = resolve;
    });
    const origSet = vi.spyOn((await import("../services/cache.js")).cache, "set");
    origSet.mockImplementationOnce(async (key, value, ttl) => {
      shared.setCalls.push({ key, ttlSeconds: ttl });
      shared.store.set(key, {
        value: JSON.parse(JSON.stringify(value)),
        expiresAt: shared.nowMs + ttl * 1000,
      });
      await setGate;
    });
    vi.spyOn(Block, "find").mockImplementation((() => chain([])) as never);

    const req = hiddenAuthorIds(ME);
    await vi.waitFor(() => expect(shared.setCalls).toHaveLength(1));
    await invalidateBlocks(ME);
    releaseSet();
    await req;

    expect(shared.store.has(`blocks:hidden:${ME}`)).toBe(false);
    expect(
      shared.delCalls.filter((k) => k === `blocks:hidden:${ME}`).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("still invalidates caches after Block.updateOne even if endFollow fails", async () => {
    vi.spyOn(User, "findOne").mockReturnValue({
      collation: () => chain({ _id: SAM, username: "sam", banned: false }),
    } as never);
    vi.spyOn(Block, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(Follow, "deleteMany").mockRejectedValue(new Error("follow cleanup failed"));
    shared.store.set(`blocks:hidden:${ME}`, { value: [], expiresAt: shared.nowMs + 30_000 });

    const res = await request(app).put("/api/users/sam/block").set(auth).send({ kind: "block" });
    expect(res.status).toBe(500);
    expect(shared.store.has(`blocks:hidden:${ME}`)).toBe(false);
  });
});
