import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { postPageQuerySchema } from "@commune/shared";
import { createApp } from "../app.js";
import { Bookmark } from "../models/Bookmark.js";
import { Like } from "../models/Like.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const token = signAccessToken(ME);

afterEach(() => vi.restoreAllMocks());

/** Ids that sort in creation order, like real ObjectIds: index 0 is the oldest post. */
const idOf = (n: number) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, "0"));
const TOTAL = 30;
const author = { _id: idOf(999_999), username: "sam", avatarUrl: null };
const STORE = Array.from({ length: TOTAL }, (_, i) => ({
  _id: idOf(i + 1),
  content: `post ${i + 1}`,
  imageUrl: null,
  author,
  likeCount: 0,
  commentCount: 0,
  createdAt: new Date(2026, 0, 1, 0, i),
}));

/** Newest first, like the feed. `ids` lists the ids a page holds, as numbers (1 is the oldest). */
const numbers = (body: { items: { id: string }[] }) =>
  body.items.map((p) => parseInt(p.id.slice(-8), 16));

/** Post.find answered from STORE, honouring the id range, the sort direction and the limit. */
function fakePosts() {
  return vi.spyOn(Post, "find").mockImplementation(((filter: {
    _id?: { $lt?: string; $gt?: string; $ne?: unknown };
  }) => {
    let dir = -1;
    let max = Infinity;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.populate = () => q;
    q.sort = (s: { _id: number }) => {
      dir = s._id;
      return q;
    };
    q.limit = (n: number) => {
      max = n;
      return q;
    };
    q.lean = () => {
      const lt = filter._id?.$lt;
      const gt = filter._id?.$gt;
      const rows = STORE.filter(
        (p) => (!lt || p._id.toString() < lt) && (!gt || p._id.toString() > gt),
      );
      rows.sort((a, b) => dir * (a._id.toString() < b._id.toString() ? -1 : 1));
      return Promise.resolve(rows.slice(0, max));
    };
    return q;
  }) as never);
}

function otherLookups() {
  const empty = () => ({ select: () => ({ lean: () => Promise.resolve([]) }) });
  vi.spyOn(Like, "find").mockImplementation(empty as never);
  vi.spyOn(Bookmark, "find").mockImplementation(empty as never);
}

const feed = async (query: string) => {
  fakePosts();
  otherLookups();
  return call(app, "get", `/api/posts${query}`, token);
};

describe("post pages going older (cursor)", () => {
  it("the first page starts at the top and says where the next one starts", async () => {
    const res = await feed("?limit=10");
    expect(res.status).toBe(200);
    expect(numbers(res.body)).toEqual([30, 29, 28, 27, 26, 25, 24, 23, 22, 21]);
    expect(res.body.nextCursor).toBe(idOf(21).toString());
    expect(res.body.previousCursor).toBeNull();
  });

  it("a later page says where to ask for the page above it", async () => {
    const res = await feed(`?limit=10&cursor=${idOf(21)}`);
    expect(numbers(res.body)).toEqual([20, 19, 18, 17, 16, 15, 14, 13, 12, 11]);
    expect(res.body.nextCursor).toBe(idOf(11).toString());
    expect(res.body.previousCursor).toBe(idOf(20).toString());
  });

  it("the last page has no next cursor", async () => {
    const res = await feed(`?limit=10&cursor=${idOf(11)}`);
    expect(numbers(res.body)).toHaveLength(10);
    expect(res.body.nextCursor).toBeNull();
  });
});

describe("post pages going newer (after)", () => {
  it("returns the page just above a post, newest first, with the page above that", async () => {
    const res = await feed(`?limit=10&after=${idOf(11)}`);
    expect(res.status).toBe(200);
    // The nearest ten newer than 11, so 12..21, shown newest first.
    expect(numbers(res.body)).toEqual([21, 20, 19, 18, 17, 16, 15, 14, 13, 12]);
    expect(res.body.previousCursor).toBe(idOf(21).toString());
  });

  it("walking up page by page meets every post once and ends at the top", async () => {
    let after = idOf(11).toString();
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await feed(`?limit=10&after=${after}`);
      seen.push(...numbers(res.body));
      if (!res.body.previousCursor) break;
      after = res.body.previousCursor;
    }
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 19 }, (_, i) => i + 12));
  });

  it("the page that reaches the top has no previous cursor", async () => {
    const res = await feed(`?limit=10&after=${idOf(25)}`);
    expect(numbers(res.body)).toEqual([30, 29, 28, 27, 26]);
    expect(res.body.previousCursor).toBeNull();
  });

  it("is empty when nothing is newer", async () => {
    const res = await feed(`?after=${idOf(30)}`);
    expect(res.body.items).toEqual([]);
    expect(res.body.previousCursor).toBeNull();
  });

  it("reads only the nearest newer posts, oldest first, with a limit", async () => {
    const find = fakePosts();
    otherLookups();
    await call(app, "get", `/api/posts?limit=5&after=${idOf(11)}`, token);
    expect(find).toHaveBeenCalledWith({ _id: { $gt: idOf(11).toString() } });
  });
});

describe("cursor and after validation", () => {
  it("refuses a bad value, and both at once", async () => {
    expect((await feed("?after=nope")).status).toBe(400);
    expect((await feed("?cursor=nope")).status).toBe(400);
    const both = await feed(`?cursor=${idOf(5)}&after=${idOf(3)}`);
    expect(both.status).toBe(400);
  });

  it("only the post list routes accept after", () => {
    expect(postPageQuerySchema.parse({ after: "abc" }).after).toBe("abc");
  });
});

describe("a pinned post stays first, once", () => {
  it("is added to an after page only when that page reaches the top", async () => {
    const pinned = STORE[3]!;
    fakePosts();
    otherLookups();
    vi.spyOn(User, "findOne").mockReturnValue({
      collation: () => ({
        lean: () => Promise.resolve({ _id: author._id, username: "sam", pinnedPost: pinned._id }),
      }),
    } as never);
    vi.spyOn(Post, "findOne").mockReturnValue({
      select: () => ({
        populate: () => ({ populate: () => ({ lean: () => Promise.resolve(pinned) }) }),
      }),
    } as never);

    const top = await call(app, "get", `/api/users/sam/posts?limit=10&after=${idOf(25)}`, token);
    expect(numbers(top.body)[0]).toBe(4);
    expect(numbers(top.body).filter((n) => n === 4)).toHaveLength(1);

    const middle = await call(app, "get", `/api/users/sam/posts?limit=5&after=${idOf(10)}`, token);
    expect(numbers(middle.body)).not.toContain(4);
  });
});
