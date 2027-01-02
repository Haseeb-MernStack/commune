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
      async incr(key: string, ttlSeconds?: number): Promise<number> {
        const current = shared.store.get(key);
        const next = (current && current.expiresAt > shared.nowMs ? Number(current.value) : 0) + 1;
        shared.store.set(key, {
          value: next,
          expiresAt:
            ttlSeconds === undefined
              ? Number.MAX_SAFE_INTEGER
              : current && current.expiresAt > shared.nowMs
                ? current.expiresAt
                : shared.nowMs + ttlSeconds * 1000,
        });
        return next;
      },
      async incrShared(key: string, ttlSeconds?: number): Promise<number | null> {
        return this.incr(key, ttlSeconds);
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
import { Bookmark } from "../models/Bookmark.js";
import { Comment } from "../models/Comment.js";
import { Community } from "../models/Community.js";
import { Follow } from "../models/Follow.js";
import { Like } from "../models/Like.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { clearPublicFeedCache } from "../controllers/publicController.js";
import { banUser, unbanUser } from "../services/moderationService.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = "507f1f77bcf86cd799439011";
const BANNED = oid();
const ACTIVE = oid();
const token = signAccessToken(ME);
const auth = { Authorization: `Bearer ${token}` };

function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate", "collation"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

function stubPostAux() {
  vi.spyOn(Like, "find").mockImplementation((() => chain([])) as never);
  vi.spyOn(Bookmark, "find").mockImplementation((() => chain([])) as never);
  vi.spyOn(Purchase, "find").mockImplementation((() => chain([])) as never);
}

beforeEach(async () => {
  shared.on = false;
  shared.nowMs = 1_000_000;
  shared.store.clear();
  shared.setCalls.length = 0;
  shared.delCalls.length = 0;
  await clearPublicFeedCache();
  mockUser({ role: "user", banned: false });
});

afterEach(() => vi.restoreAllMocks());

describe("banned author query exclusion (#1143)", () => {
  it("excludes banned authors in the trending Post.find query so candidate slots stay full", async () => {
    vi.spyOn(User, "find").mockImplementation((() => chain([{ _id: BANNED }])) as never);
    const activePost = {
      _id: oid(),
      content: "Healthy post",
      imageUrl: null,
      author: { _id: ACTIVE, username: "alice", avatarUrl: null },
      likeCount: 5,
      commentCount: 1,
      createdAt: new Date(),
    };
    const find = vi.spyOn(Post, "find").mockReturnValue(chain([activePost]) as never);

    const res = await request(app).get("/api/public/posts/trending?limit=10");
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { content: string }) => p.content)).toEqual(["Healthy post"]);
    const [filter] = find.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(filter.author).toEqual({ $nin: [BANNED] });
  });

  it("excludes banned authors in GET /api/public/posts", async () => {
    vi.spyOn(User, "find").mockImplementation((() => chain([{ _id: BANNED }])) as never);
    const find = vi.spyOn(Post, "find").mockReturnValue(chain([]) as never);

    const res = await request(app).get("/api/public/posts");
    expect(res.status).toBe(200);
    expect(find).toHaveBeenCalledWith({
      priceCents: null,
      author: { $nin: [BANNED] },
    });
  });

  it("excludes banned authors in GET /api/posts (all & following), community posts, search, saved, comments, and profile posts", async () => {
    vi.spyOn(User, "find").mockImplementation((() => chain([{ _id: BANNED }])) as never);
    stubPostAux();
    const postFind = vi.spyOn(Post, "find").mockReturnValue(chain([]) as never);
    const postAggregate = vi.spyOn(Post, "aggregate").mockResolvedValue([] as never);
    vi.spyOn(Post, "populate").mockImplementation(((rows: unknown) =>
      Promise.resolve(rows)) as never);
    vi.spyOn(Follow, "find").mockReturnValue(
      chain([{ following: BANNED }, { following: ACTIVE }]) as never,
    );
    vi.spyOn(Community, "findOne").mockReturnValue(
      chain({ _id: oid(), slug: "news", name: "News" }) as never,
    );
    vi.spyOn(Comment, "find").mockReturnValue(chain([]) as never);

    await request(app).get("/api/posts?feed=all").set(auth);
    expect(postFind.mock.calls[0]?.[0]).toMatchObject({ author: { $nin: [BANNED] } });

    postFind.mockClear();
    await request(app).get("/api/posts?feed=following").set(auth);
    expect(postFind.mock.calls[0]?.[0]).toMatchObject({
      author: { $in: [ACTIVE, ME] },
    });

    postFind.mockClear();
    await request(app).get("/api/communities/news/posts").set(auth);
    expect(postFind.mock.calls[0]?.[0]).toMatchObject({ author: { $nin: [BANNED] } });

    await request(app).get("/api/search/posts?q=hello").set(auth);
    const pipeline = postAggregate.mock.calls[0]?.[0] as Array<{
      $match?: Record<string, unknown>;
    }>;
    expect(pipeline[0]?.$match?.author).toEqual({ $nin: [BANNED] });

    const commentFind = vi.mocked(Comment.find);
    await request(app).get(`/api/posts/${oid()}/comments`).set(auth);
    expect(commentFind.mock.calls[0]?.[0]).toMatchObject({ author: { $nin: [BANNED] } });

    const activeSavedId = oid();
    const bookmarkRowId = oid();
    const bookmarkAggregate = vi
      .spyOn(Bookmark, "aggregate")
      .mockResolvedValue([{ _id: bookmarkRowId, post: activeSavedId }] as never);
    postFind.mockReturnValueOnce(
      chain([
        {
          _id: activeSavedId,
          content: "Active saved",
          imageUrl: null,
          author: { _id: ACTIVE, username: "good", avatarUrl: null },
          likeCount: 0,
          commentCount: 0,
          createdAt: new Date(),
        },
      ]) as never,
    );
    const savedRes = await request(app).get("/api/posts/saved").set(auth);
    expect(savedRes.status).toBe(200);
    expect(savedRes.body.items.map((p: { content: string }) => p.content)).toEqual([
      "Active saved",
    ]);
    const savedPipeline = bookmarkAggregate.mock.calls[0]?.[0] as unknown as Array<
      Record<string, unknown>
    >;
    const authorFilterIndex = savedPipeline.findIndex(
      (stage) => (stage.$match as { "postDoc.author"?: unknown } | undefined)?.["postDoc.author"],
    );
    const limitIndex = savedPipeline.findIndex((stage) => "$limit" in stage);
    expect(authorFilterIndex).toBeGreaterThan(-1);
    expect(limitIndex).toBeGreaterThan(authorFilterIndex);
    expect(savedPipeline[authorFilterIndex]).toEqual({
      $match: { "postDoc.author": { $nin: [BANNED] } },
    });

    vi.spyOn(User, "findOne").mockReturnValue(
      chain({
        _id: BANNED,
        username: "baduser",
        banned: true,
        hideConnections: false,
      }) as never,
    );
    postFind.mockClear();
    const profilePostsRes = await request(app).get("/api/users/baduser/posts").set(auth);
    expect(profilePostsRes.status).toBe(200);
    expect(profilePostsRes.body.items).toEqual([]);
    expect(postFind).not.toHaveBeenCalled();
  });

  it("hides newly banned author's posts immediately across cached public feeds and restores on unban", async () => {
    shared.on = true;
    let banned = false;
    vi.spyOn(User, "find").mockImplementation((() =>
      chain(banned ? [{ _id: BANNED }] : [])) as never);
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(RefreshToken, "deleteMany").mockResolvedValue({} as never);
    const trendingRow = (authorId: mongoose.Types.ObjectId, content: string) => ({
      _id: oid(),
      content,
      imageUrl: null,
      author: { _id: authorId, username: "user", avatarUrl: null },
      likeCount: 5,
      commentCount: 0,
      createdAt: new Date(),
    });

    const postFind = vi
      .spyOn(Post, "find")
      .mockImplementation((() =>
        chain(
          banned ? [trendingRow(ACTIVE, "Clean post")] : [trendingRow(BANNED, "Bad post")],
        )) as never);

    const beforeBan = await request(app).get("/api/public/posts/trending?limit=10");
    expect(beforeBan.body.items.map((p: { content: string }) => p.content)).toEqual(["Bad post"]);
    expect(postFind).toHaveBeenCalledTimes(1);

    banned = true;
    await banUser(BANNED.toString(), { removePosts: false });

    const afterBan = await request(app).get("/api/public/posts/trending?limit=10");
    expect(afterBan.body.items.map((p: { content: string }) => p.content)).toEqual(["Clean post"]);
    expect(postFind).toHaveBeenCalledTimes(2);

    banned = false;
    await unbanUser(BANNED.toString());

    const afterUnban = await request(app).get("/api/public/posts/trending?limit=10");
    expect(afterUnban.body.items.map((p: { content: string }) => p.content)).toEqual(["Bad post"]);
    expect(postFind).toHaveBeenCalledTimes(3);
  });

  it("ignores stale banned-author writes from concurrent readers across instances via shared generation", async () => {
    shared.on = true;
    const { bannedAuthorIds, invalidateBannedAuthors } =
      await import("../services/bannedAuthors.js");

    let releaseFirstQuery!: () => void;
    const firstQueryGate = new Promise<void>((resolve) => {
      releaseFirstQuery = resolve;
    });

    vi.spyOn(User, "find")
      .mockImplementationOnce((() => ({
        select: () => ({
          lean: async () => {
            await firstQueryGate;
            return [];
          },
        }),
      })) as never)
      .mockImplementation((() => chain([{ _id: BANNED }])) as never);

    // Instance B starts loading pre-ban state.
    const staleReader = bannedAuthorIds();
    await vi.waitFor(() => expect(User.find).toHaveBeenCalledTimes(1));

    // Instance A (or another worker) commits a ban and bumps the shared generation.
    await invalidateBannedAuthors();
    releaseFirstQuery();

    // Instance B finishes its slow query; it must not pollute the new generation.
    expect(await staleReader).toEqual([]);

    const freshReader = await bannedAuthorIds();
    expect(freshReader.map(String)).toEqual([BANNED.toString()]);
  });

  it("invalidates banned-author IDs before advancing public feed generation in banUser", async () => {
    shared.on = true;
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(RefreshToken, "deleteMany").mockResolvedValue({} as never);

    const cacheMod = await import("../services/cache.js");
    const incrOrder: string[] = [];
    const origIncrShared = cacheMod.cache.incrShared!.bind(cacheMod.cache);
    vi.spyOn(cacheMod.cache, "incrShared").mockImplementation(async (key, ttl) => {
      incrOrder.push(key);
      return origIncrShared(key, ttl);
    });

    await banUser(BANNED.toString(), { removePosts: false });
    expect(incrOrder).toEqual(["banned:authors:gen", "public:posts:gen"]);
  });

  it("purges active versioned payload keys directly if shared generation INCR fails", async () => {
    shared.on = true;
    const cacheMod = await import("../services/cache.js");
    const { invalidateBannedAuthors } = await import("../services/bannedAuthors.js");
    await cacheMod.cache.set("banned:authors:gen", 3, 86_400);
    await cacheMod.cache.set("banned:authors:v3", [BANNED.toString()], 300);
    await cacheMod.cache.set("public:posts:gen", 4, 86_400);
    await cacheMod.cache.set("public:posts:trending:v4", ["stale-post"], 60);

    vi.spyOn(cacheMod.cache, "incrShared").mockResolvedValue(null);

    await invalidateBannedAuthors();
    await clearPublicFeedCache(true);

    expect(shared.delCalls).toContain("banned:authors:v3");
    expect(shared.delCalls).toContain("public:posts:trending:v4");
  });
});
