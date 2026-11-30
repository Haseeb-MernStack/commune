import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Comment } from "../models/Comment.js";
import { signAccessToken } from "../utils/tokens.js";
import { call, mockUser } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const OTHER = "507f1f77bcf86cd799439099";
const POST_ID = "507f1f77bcf86cd799439012";
const token = signAccessToken(ME);

afterEach(() => vi.restoreAllMocks());

/** A query stand-in: every chained call returns itself and lean() gives `value`. */
function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

const oid = (n: number) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, "0"));

type Stored = ReturnType<typeof store>[number];

/** `count` stored comments with ascending ids; every third one is by someone else. */
function store(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    _id: oid(i + 1),
    post: new mongoose.Types.ObjectId(POST_ID),
    content: `comment ${i + 1}`,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    author: {
      _id: new mongoose.Types.ObjectId(i % 3 === 0 ? OTHER : ME),
      username: i % 3 === 0 ? "other" : "test_user",
      avatarUrl: null,
      plusUntil: null,
    },
  }));
}

/**
 * Answers Comment.find from `rows`, honouring the cursor, the hidden-author filter and the
 * limit, so the test exercises the real paging arithmetic rather than a fixed reply.
 */
function mockStore(rows: Stored[], hidden: string[] = []) {
  mockUser({ role: "user", banned: false });
  vi.spyOn(Block, "find").mockReturnValue(
    chain(hidden.map((id) => ({ blocked: new mongoose.Types.ObjectId(id) }))),
  );
  return vi.spyOn(Comment, "find").mockImplementation(((filter: Record<string, never>) => {
    const f = filter as unknown as {
      post: string;
      _id?: { $gt: string };
      author?: { $nin: mongoose.Types.ObjectId[] };
    };
    let out = rows.filter((r) => r.post.toString() === String(f.post));
    if (f._id?.$gt) out = out.filter((r) => r._id.toString() > String(f._id!.$gt));
    const nin = f.author?.$nin;
    if (nin) out = out.filter((r) => !nin.some((h) => h.toString() === r.author._id.toString()));
    const q: Record<string, unknown> = {};
    q.sort = () => q;
    q.limit = (n: number) => {
      out = out.slice(0, n);
      return q;
    };
    q.populate = () => q;
    q.lean = () => Promise.resolve(out);
    return q;
  }) as never);
}

const get = (query = "") => call(app, "get", `/api/posts/${POST_ID}/comments${query}`, token);

describe("GET /api/posts/:id/comments", () => {
  it("requires a login", async () => {
    const res = await call(app, "get", `/api/posts/${POST_ID}/comments`);
    expect(res.status).toBe(401);
  });

  it("returns one page and a cursor to the next", async () => {
    mockStore(store(25));
    const res = await get();
    expect(res.status).toBe(200);
    // The default page is 20, so 25 stored comments do not all arrive at once.
    expect(res.body.items).toHaveLength(20);
    expect(res.body.items[0].content).toBe("comment 1");
    expect(res.body.nextCursor).toBe(oid(20).toString());
  });

  it("ends the list with a null cursor when nothing is left", async () => {
    mockStore(store(5));
    const res = await get("?limit=20");
    expect(res.body.items).toHaveLength(5);
    expect(res.body.nextCursor).toBeNull();
  });

  it("walks every comment across pages with no duplicates and no gaps", async () => {
    mockStore(store(25));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: { body: { items: { id: string }[]; nextCursor: string | null } } = await get(
        `?limit=7${cursor ? `&cursor=${cursor}` : ""}`,
      );
      seen.push(...res.body.items.map((c) => c.id));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(4);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual(store(25).map((c) => c._id.toString()));
  });

  it("leaves out comments by an author this viewer has hidden", async () => {
    mockStore(store(9), [OTHER]);
    const res = await get();
    // Every third comment is theirs: 9 stored, 3 hidden.
    expect(res.body.items).toHaveLength(6);
    expect(res.body.items.every((c: { author: { username: string } }) => c.author.username)).toBe(
      true,
    );
    expect(
      res.body.items.some((c: { author: { username: string } }) => c.author.username === "other"),
    ).toBe(false);
  });

  it("rejects a cursor that is not an id", async () => {
    mockStore(store(3));
    const res = await get("?cursor=not-an-id");
    expect(res.status).toBe(400);
  });
});
