import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Comment } from "../models/Comment.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { signAccessToken } from "../utils/tokens.js";
import { call, mockUser } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const POST_AUTHOR = "507f1f77bcf86cd799439022";
const POST_ID = "507f1f77bcf86cd799439012";
const COMMENT_ID = "507f1f77bcf86cd799439013";
const token = signAccessToken(ME);

afterEach(() => vi.restoreAllMocks());

/** A query stand-in: every chained call returns itself and lean() gives `value`. */
function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

/** The post being commented on, its author, and a clean block table. */
function mockHappyPath() {
  mockUser({ role: "user", banned: false });
  vi.spyOn(Post, "findById").mockReturnValue(
    chain({
      _id: new mongoose.Types.ObjectId(POST_ID),
      author: new mongoose.Types.ObjectId(POST_AUTHOR),
    }),
  );
  // Nobody has blocked anybody: covers both assertNotBlockedBy and notify's own check.
  vi.spyOn(Block, "exists").mockResolvedValue(null as never);
  vi.spyOn(Block, "find").mockReturnValue(chain([]));
  vi.spyOn(Notification, "create").mockResolvedValue({} as never);
  const increment = vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
  const created = {
    _id: new mongoose.Types.ObjectId(COMMENT_ID),
    post: new mongoose.Types.ObjectId(POST_ID),
    author: new mongoose.Types.ObjectId(ME),
    content: "nice post",
    createdAt: new Date("2026-11-30T00:00:00.000Z"),
  };
  vi.spyOn(Comment, "create").mockResolvedValue(created as never);
  const read = vi.spyOn(Comment, "findById").mockReturnValue(
    chain({
      ...created,
      author: {
        _id: new mongoose.Types.ObjectId(ME),
        username: "test_user",
        avatarUrl: null,
        plusUntil: null,
      },
    }),
  );
  return { read, increment };
}

describe("POST /api/posts/:id/comments", () => {
  it("requires a login", async () => {
    const res = await call(app, "post", `/api/posts/${POST_ID}/comments`).send({
      content: "nice post",
    });
    expect(res.status).toBe(401);
  });

  it("returns the created comment", async () => {
    mockHappyPath();
    const res = await call(app, "post", `/api/posts/${POST_ID}/comments`, token).send({
      content: "nice post",
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(COMMENT_ID);
    expect(res.body.postId).toBe(POST_ID);
    expect(res.body.content).toBe("nice post");
  });

  // Regression: the lookup took a filter object instead of the new comment's id, so Mongoose
  // cast `_id` to `{ post, author }`, threw a CastError and the request answered 404 even
  // though the comment had been stored and the count raised.
  it("reads the stored comment back by its own id", async () => {
    const { read } = mockHappyPath();
    await call(app, "post", `/api/posts/${POST_ID}/comments`, token).send({
      content: "nice post",
    });
    expect(read).toHaveBeenCalledTimes(1);
    const [lookup] = read.mock.calls[0] as unknown as [unknown];
    expect(mongoose.isValidObjectId(lookup)).toBe(true);
    expect(String(lookup)).toBe(COMMENT_ID);
  });

  it("raises the post's comment count once", async () => {
    const { increment } = mockHappyPath();
    await call(app, "post", `/api/posts/${POST_ID}/comments`, token).send({
      content: "nice post",
    });
    expect(increment).toHaveBeenCalledTimes(1);
    const [filter, change] = increment.mock.calls[0] as unknown as [
      { _id: string },
      { $inc: { commentCount: number } },
    ];
    expect(String(filter._id)).toBe(POST_ID);
    expect(change).toEqual({ $inc: { commentCount: 1 } });
  });
});
