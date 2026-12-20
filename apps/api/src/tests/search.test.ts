import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { searchQuerySchema } from "@commune/shared";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Bookmark } from "../models/Bookmark.js";
import { Follow } from "../models/Follow.js";
import { Like } from "../models/Like.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { User } from "../models/User.js";
import { escapeRegex } from "../utils/regex.js";
import { SEARCH_MAX_PAGES, encodeCursor } from "../utils/searchCursor.js";
import { signAccessToken } from "../utils/tokens.js";

const app = createApp();
const ME = new mongoose.Types.ObjectId().toString();
const auth = { Authorization: `Bearer ${signAccessToken(ME)}` };

afterEach(() => {
  vi.restoreAllMocks();
});

/** Mimics the Mongoose query chain: every step returns the same object, `lean` resolves. */
function queryChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const step of ["sort", "skip", "limit", "select", "populate"]) {
    chain[step] = vi.fn(() => chain);
  }
  chain.lean = () => Promise.resolve(result);
  return chain;
}

describe("escapeRegex", () => {
  it("neutralises regex characters", () => {
    expect(escapeRegex("a.b*c")).toBe("a\\.b\\*c");
    expect(new RegExp(`^${escapeRegex("(x)+")}`).test("(x)+")).toBe(true);
  });
});

describe("searchQuerySchema", () => {
  it("trims, requires 2+ characters and bounds the cursor", () => {
    expect(searchQuerySchema.parse({ q: "  sam  " })).toEqual({ q: "sam" });
    expect(searchQuerySchema.parse({ q: "sam", cursor: "abc" })).toEqual({
      q: "sam",
      cursor: "abc",
    });
    expect(searchQuerySchema.safeParse({ q: "a" }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: "x".repeat(51) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: "sam", cursor: "x".repeat(201) }).success).toBe(false);
  });
});

describe("search routes", () => {
  it("require a login", async () => {
    expect((await request(app).get("/api/search/users?q=sam")).status).toBe(401);
    expect((await request(app).get("/api/search/posts?q=sam")).status).toBe(401);
  });

  it("reject a missing or too-short query", async () => {
    expect((await request(app).get("/api/search/users").set(auth)).status).toBe(400);
    expect((await request(app).get("/api/search/posts?q=a").set(auth)).status).toBe(400);
  });
});

describe("GET /api/search/users", () => {
  it("matches usernames by escaped prefix and hides suspended accounts", async () => {
    const find = vi
      .spyOn(User, "find")
      .mockReturnValue(
        queryChain([
          { _id: new mongoose.Types.ObjectId(), username: "sam_dev", bio: "hi", avatarUrl: null },
        ]) as never,
      );
    const res = await request(app).get("/api/search/users?q=sa.m").set(auth);
    expect(res.status).toBe(200);
    expect(find).toHaveBeenCalledWith({
      username: { $regex: "^sa\\.m", $options: "i" },
      banned: { $ne: true },
    });
    expect(res.body.items).toEqual([
      { id: expect.any(String), username: "sam_dev", bio: "hi", avatarUrl: null, plus: false },
    ]);
    expect(res.body.nextCursor).toBeNull();
  });

  it("reports a next page when there are more than 20 results", async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      username: `sam${i}`,
      bio: "",
      avatarUrl: null,
    }));
    vi.spyOn(User, "find").mockReturnValue(queryChain(rows) as never);
    const res = await request(app).get("/api/search/users?q=sam").set(auth);
    expect(res.body.items).toHaveLength(20);
    expect(res.body.nextCursor).toEqual(expect.any(String));
  });

  it("starts the next page after the last name, without skip", async () => {
    const chain = queryChain([]);
    const find = vi.spyOn(User, "find").mockReturnValue(chain as never);
    const cursor = encodeCursor({ username: "sam19", depth: 1 });

    const res = await request(app).get(`/api/search/users?q=sam&cursor=${cursor}`).set(auth);

    expect(res.status).toBe(200);
    expect(find).toHaveBeenCalledWith({
      username: { $regex: "^sam", $options: "i", $gt: "sam19" },
      banned: { $ne: true },
    });
    expect(chain.skip).not.toHaveBeenCalled();
  });

  it("rejects a cursor it did not make, and stops at the maximum depth", async () => {
    const bad = await request(app).get("/api/search/users?q=sam&cursor=not-a-cursor").set(auth);
    expect(bad.status).toBe(400);

    const tooDeep = encodeCursor({ username: "sam", depth: SEARCH_MAX_PAGES });
    const res = await request(app).get(`/api/search/users?q=sam&cursor=${tooDeep}`).set(auth);
    expect(res.status).toBe(400);

    const rows = Array.from({ length: 21 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      username: `sam${i}`,
    }));
    vi.spyOn(User, "find").mockReturnValue(queryChain(rows) as never);
    const lastAllowed = encodeCursor({ username: "sa", depth: SEARCH_MAX_PAGES - 1 });
    const last = await request(app).get(`/api/search/users?q=sam&cursor=${lastAllowed}`).set(auth);
    expect(last.body.nextCursor).toBeNull();
  });
});

describe("GET /api/search/posts", () => {
  const author = { _id: new mongoose.Types.ObjectId(), username: "sam", avatarUrl: null };
  const base = {
    imageUrl: null,
    author,
    likeCount: 0,
    commentCount: 0,
    createdAt: new Date(),
  };

  it("uses a text search and never leaks locked content", async () => {
    const free = { ...base, _id: new mongoose.Types.ObjectId(), content: "hello world" };
    const paid = {
      ...base,
      _id: new mongoose.Types.ObjectId(),
      content: "hello teaser",
      priceCents: 500,
      premiumContent: "TOP SECRET TEXT",
    };
    const aggregate = vi.spyOn(Post, "aggregate").mockResolvedValue([
      { ...free, score: 2 },
      { ...paid, score: 1 },
    ] as never);
    vi.spyOn(Post, "populate").mockImplementation(((rows: unknown) =>
      Promise.resolve(rows)) as never);
    vi.spyOn(Like, "find").mockReturnValue(queryChain([]) as never);
    vi.spyOn(Bookmark, "find").mockReturnValue(queryChain([]) as never);
    vi.spyOn(Purchase, "find").mockReturnValue(queryChain([]) as never);

    const res = await request(app).get("/api/search/posts?q=hello").set(auth);
    expect(res.status).toBe(200);
    const pipeline = aggregate.mock.calls[0]![0] as unknown as Record<string, unknown>[];
    expect(pipeline[0]).toEqual({ $match: { $text: { $search: "hello" } } });
    expect(pipeline).toContainEqual({ $sort: { score: -1, _id: -1 } });
    expect(pipeline).toContainEqual({ $project: { premiumContent: 0 } });
    expect(JSON.stringify(pipeline)).not.toContain("$skip");
    expect(res.body.items).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain("TOP SECRET TEXT");
    expect(res.body.items[1].locked).toBe(true);
  });
});

describe("GET /api/search/posts paging", () => {
  const author = { _id: new mongoose.Types.ObjectId(), username: "sam", avatarUrl: null };
  const post = (score: number) => ({
    _id: new mongoose.Types.ObjectId(),
    content: `hello ${score}`,
    imageUrl: null,
    author,
    likeCount: 0,
    commentCount: 0,
    createdAt: new Date(),
    score,
  });

  it("continues after the last score and id of the previous page", async () => {
    const rows = Array.from({ length: 21 }, (_, i) => post(30 - i));
    const aggregate = vi.spyOn(Post, "aggregate").mockResolvedValueOnce(rows as never);
    vi.spyOn(Post, "populate").mockImplementation(((r: unknown) => Promise.resolve(r)) as never);
    vi.spyOn(Like, "find").mockReturnValue(queryChain([]) as never);
    vi.spyOn(Bookmark, "find").mockReturnValue(queryChain([]) as never);
    vi.spyOn(Purchase, "find").mockReturnValue(queryChain([]) as never);

    const first = await request(app).get("/api/search/posts?q=hello").set(auth);
    expect(first.body.items).toHaveLength(20);
    expect(first.body.nextCursor).toEqual(expect.any(String));

    aggregate.mockResolvedValueOnce([] as never);
    await request(app).get(`/api/search/posts?q=hello&cursor=${first.body.nextCursor}`).set(auth);

    const lastShown = rows[19]!;
    const pipeline = aggregate.mock.calls[1]![0] as unknown as Record<string, unknown>[];
    expect(pipeline[2]).toEqual({
      $match: {
        $or: [
          { score: { $lt: lastShown.score } },
          { score: lastShown.score, _id: { $lt: lastShown._id } },
        ],
      },
    });
  });

  it("rejects a malformed cursor", async () => {
    const cursor = encodeCursor({ score: 1, id: "not-an-id", depth: 1 } as never);
    const res = await request(app).get(`/api/search/posts?q=hello&cursor=${cursor}`).set(auth);
    expect(res.status).toBe(400);
  });
});

describe("GET /api/search/posts filters", () => {
  const FRIEND = new mongoose.Types.ObjectId();
  const OTHER_FRIEND = new mongoose.Types.ObjectId();

  /** Runs one search and returns the $match stage that was sent to MongoDB. */
  async function matchFor(query: string) {
    const aggregate = vi.spyOn(Post, "aggregate").mockResolvedValue([] as never);
    vi.spyOn(Post, "populate").mockImplementation(((rows: unknown) =>
      Promise.resolve(rows)) as never);
    vi.spyOn(Like, "find").mockReturnValue(queryChain([]) as never);
    vi.spyOn(Bookmark, "find").mockReturnValue(queryChain([]) as never);
    vi.spyOn(Purchase, "find").mockReturnValue(queryChain([]) as never);
    const res = await request(app).get(`/api/search/posts?q=hello${query}`).set(auth);
    const pipeline = aggregate.mock.calls[0]?.[0] as unknown as
      | { $match?: Record<string, unknown> }[]
      | undefined;
    return { res, match: pipeline?.[0]?.$match, aggregate };
  }

  const follows = (ids: mongoose.Types.ObjectId[]) =>
    vi
      .spyOn(Follow, "find")
      .mockReturnValue(queryChain(ids.map((following) => ({ following }))) as never);

  it("adds nothing without filters", async () => {
    const { res, match } = await matchFor("");
    expect(res.status).toBe(200);
    expect(match).toEqual({ $text: { $search: "hello" } });
  });

  it("hasImage keeps only posts that have an image", async () => {
    const { match } = await matchFor("&hasImage=true");
    expect(match).toEqual({ $text: { $search: "hello" }, imageUrl: { $ne: null } });
  });

  it("hasImage=false is the same as no filter", async () => {
    const { match } = await matchFor("&hasImage=false");
    expect(match).toEqual({ $text: { $search: "hello" } });
  });

  it.each([
    ["day", 24],
    ["week", 7 * 24],
    ["month", 30 * 24],
    ["year", 365 * 24],
  ])("since=%s means the last %i hours, worked out by the server", async (word, hours) => {
    const before = Date.now();
    const { res, match } = await matchFor(`&since=${word}`);
    const after = Date.now();
    expect(res.status).toBe(200);
    const from = (match!.createdAt as { $gte: Date }).$gte.getTime();
    expect(from).toBeGreaterThanOrEqual(before - hours * 3_600_000);
    expect(from).toBeLessThanOrEqual(after - hours * 3_600_000);
  });

  it("following keeps only people the signed-in person follows", async () => {
    const find = follows([FRIEND, OTHER_FRIEND]);
    const { match } = await matchFor("&following=true");
    // The list comes from the session, never from the request.
    expect(find).toHaveBeenCalledWith({ follower: ME });
    expect(match!.author).toEqual({ $in: [FRIEND, OTHER_FRIEND] });
  });

  it("following with nobody followed finds nothing instead of everything", async () => {
    follows([]);
    const { match } = await matchFor("&following=true");
    expect(match!.author).toEqual({ $in: [] });
  });

  it("following=false does not look anyone up", async () => {
    const find = follows([FRIEND]);
    const { match } = await matchFor("&following=false");
    expect(find).not.toHaveBeenCalled();
    expect(match).toEqual({ $text: { $search: "hello" } });
  });

  it("all filters combine in one match", async () => {
    follows([FRIEND]);
    const { res, match } = await matchFor("&hasImage=true&since=week&following=true");
    expect(res.status).toBe(200);
    expect(match).toEqual({
      $text: { $search: "hello" },
      author: { $in: [FRIEND] },
      imageUrl: { $ne: null },
      createdAt: { $gte: expect.any(Date) },
    });
  });

  it("still leaves out blocked and muted people when following is on", async () => {
    follows([FRIEND, OTHER_FRIEND]);
    const blocked = new mongoose.Types.ObjectId();
    vi.spyOn(Block, "find").mockReturnValue(queryChain([{ blocked }]) as never);
    const { match } = await matchFor("&following=true");
    expect(match!.author).toEqual({ $nin: [blocked], $in: [FRIEND, OTHER_FRIEND] });
  });

  it.each([
    "&since=decade",
    "&since=2020-01-01",
    "&hasImage=yes",
    "&hasImage=1",
    "&following=maybe",
    "&since[$gt]=1",
    "&hasImage[$ne]=true",
  ])("rejects an invalid value (%s) with a 400 and searches nothing", async (query) => {
    const aggregate = vi.spyOn(Post, "aggregate");
    const res = await request(app).get(`/api/search/posts?q=hello${query}`).set(auth);
    expect(res.status).toBe(400);
    expect(aggregate).not.toHaveBeenCalled();
  });

  it("does not apply the filters to people search", async () => {
    vi.spyOn(User, "find").mockReturnValue(queryChain([]) as never);
    const res = await request(app).get("/api/search/users?q=sam&since=decade").set(auth);
    expect(res.status).toBe(200);
  });
});
