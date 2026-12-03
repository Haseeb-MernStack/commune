import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Bookmark } from "../models/Bookmark.js";
import { Like } from "../models/Like.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { signAccessToken } from "../utils/tokens.js";
import { call, mockUser } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const OTHER = new mongoose.Types.ObjectId();
const token = signAccessToken(ME);

afterEach(() => vi.restoreAllMocks());

/** A query stand-in that records `select` and gives `value` from lean(). */
function chain(value: unknown, selects: unknown[] = []) {
  const q: Record<string, unknown> = {};
  for (const m of ["sort", "limit", "populate"]) q[m] = () => q;
  q.select = (fields: unknown) => {
    selects.push(fields);
    return q;
  };
  q.lean = () => Promise.resolve(value);
  return q as never;
}

const paidPost = (author: mongoose.Types.ObjectId | string, content: string) => ({
  _id: new mongoose.Types.ObjectId(),
  content,
  imageUrl: null,
  priceCents: 500,
  author: { _id: new mongoose.Types.ObjectId(author), username: "sam", avatarUrl: null },
  likeCount: 0,
  commentCount: 0,
  createdAt: new Date("2026-11-01T10:00:00.000Z"),
});

describe("list endpoints and paid content (#405)", () => {
  it("never loads paid text for locked posts, and adds it only for posts the viewer may read", async () => {
    mockUser({ role: "user", banned: false });
    vi.spyOn(Block, "find").mockReturnValue(chain([]));
    vi.spyOn(Like, "find").mockReturnValue(chain([]));
    vi.spyOn(Bookmark, "find").mockReturnValue(chain([]));
    vi.spyOn(Purchase, "find").mockReturnValue(chain([]));

    const locked = paidPost(OTHER, "someone else's teaser");
    const mine = paidPost(ME, "my teaser");
    const listSelects: unknown[] = [];
    const premiumQueries: unknown[] = [];
    vi.spyOn(Post, "find").mockImplementation(((filter: { _id?: { $in?: unknown[] } }) => {
      if (filter?._id && "$in" in filter._id) {
        premiumQueries.push(filter._id.$in);
        return chain([{ _id: mine._id, premiumContent: "my paid text" }]);
      }
      return chain([locked, mine], listSelects);
    }) as never);

    const res = await call(app, "get", "/api/posts", token);

    expect(res.status).toBe(200);
    expect(listSelects).toContain("-premiumContent");
    const byContent = Object.fromEntries(
      (res.body.items as { content: string; premiumContent: string | null; locked: boolean }[]).map(
        (p) => [p.content, p],
      ),
    );
    expect(byContent["someone else's teaser"]).toMatchObject({
      locked: true,
      premiumContent: null,
    });
    expect(byContent["my teaser"]).toMatchObject({ locked: false, premiumContent: "my paid text" });
    // The follow-up query asks only for the post the viewer owns.
    expect(premiumQueries).toHaveLength(1);
    expect((premiumQueries[0] as mongoose.Types.ObjectId[]).map(String)).toEqual([
      mine._id.toString(),
    ]);
  });

  it("makes no follow-up query when no paid post is readable", async () => {
    mockUser({ role: "user", banned: false });
    vi.spyOn(Block, "find").mockReturnValue(chain([]));
    vi.spyOn(Like, "find").mockReturnValue(chain([]));
    vi.spyOn(Bookmark, "find").mockReturnValue(chain([]));
    vi.spyOn(Purchase, "find").mockReturnValue(chain([]));
    const find = vi.spyOn(Post, "find").mockReturnValue(chain([paidPost(OTHER, "teaser")]));

    const res = await call(app, "get", "/api/posts", token);

    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ locked: true, premiumContent: null });
    expect(find).toHaveBeenCalledTimes(1);
  });
});
