import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Comment } from "../models/Comment.js";
import { Post } from "../models/Post.js";
import { signAccessToken } from "../utils/tokens.js";
import { call, mockUser } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const POST_AUTHOR = "507f1f77bcf86cd799439022";
const OTHER = "507f1f77bcf86cd799439099";
const POST_ID = "507f1f77bcf86cd799439012";
const COMMENT_ID = "507f1f77bcf86cd799439013";
const token = signAccessToken(ME);

afterEach(() => {
  vi.restoreAllMocks();
});

/** A stored comment and the post it belongs to, as the database would return them. */
function mockStoredComment(commentAuthor: string, postAuthor: string = POST_AUTHOR) {
  const comment = {
    _id: new mongoose.Types.ObjectId(COMMENT_ID),
    post: new mongoose.Types.ObjectId(POST_ID),
    author: new mongoose.Types.ObjectId(commentAuthor),
  };
  const commentChain: Record<string, unknown> = {};
  commentChain.select = () => commentChain;
  commentChain.lean = () => Promise.resolve(comment);
  vi.spyOn(Comment, "findById").mockImplementation((() => commentChain) as never);
  const post = {
    _id: new mongoose.Types.ObjectId(POST_ID),
    author: new mongoose.Types.ObjectId(postAuthor),
  };
  const postChain: Record<string, unknown> = {};
  postChain.select = () => postChain;
  postChain.lean = () => Promise.resolve(post);
  vi.spyOn(Post, "findById").mockImplementation((() => postChain) as never);
}

describe("DELETE /api/comments/:id", () => {
  it("requires a login", async () => {
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`);
    expect(res.status).toBe(401);
  });

  it("lets the comment's author delete it and lowers the count", async () => {
    mockUser({ role: "user", banned: false });
    mockStoredComment(ME);
    const remove = vi.spyOn(Comment, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never);
    const decrement = vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`, token);
    expect(res.status).toBe(204);
    expect(remove).toHaveBeenCalledTimes(1);
    const [removed] = remove.mock.calls[0] as unknown as [{ _id: mongoose.Types.ObjectId }];
    expect(removed._id.toString()).toBe(COMMENT_ID);
    expect(decrement).toHaveBeenCalledTimes(1);
    const [filter, change] = decrement.mock.calls[0] as unknown as [
      { _id: mongoose.Types.ObjectId; commentCount: { $gt: number } },
      { $inc: { commentCount: number } },
    ];
    expect(filter._id.toString()).toBe(POST_ID);
    // The count never goes below zero, even if it drifted.
    expect(filter.commentCount).toEqual({ $gt: 0 });
    expect(change).toEqual({ $inc: { commentCount: -1 } });
  });

  it("lets the post's author delete someone else's comment", async () => {
    mockUser({ role: "user", banned: false });
    mockStoredComment(OTHER, ME);
    vi.spyOn(Comment, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never);
    vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`, token);
    expect(res.status).toBe(204);
  });

  it("lets an admin delete someone else's comment", async () => {
    mockUser({ role: "admin", banned: false });
    mockStoredComment(OTHER);
    vi.spyOn(Comment, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never);
    vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`, token);
    expect(res.status).toBe(204);
  });

  it("does not let someone else delete the comment", async () => {
    mockUser({ role: "user", banned: false });
    mockStoredComment(OTHER);
    const remove = vi.spyOn(Comment, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never);
    const decrement = vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`, token);
    expect(res.status).toBe(403);
    expect(remove).not.toHaveBeenCalled();
    expect(decrement).not.toHaveBeenCalled();
  });

  it("lowers the count once when the same comment is deleted twice at the same time", async () => {
    mockUser({ role: "user", banned: false });
    // Both requests find the comment and pass the checks; only one delete removes it.
    mockStoredComment(ME, ME);
    let stored = 1;
    vi.spyOn(Comment, "deleteOne").mockImplementation((async () => {
      const deletedCount = stored;
      stored = 0;
      return { acknowledged: true, deletedCount };
    }) as never);
    const decrement = vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
    const [first, second] = await Promise.all([
      call(app, "delete", `/api/comments/${COMMENT_ID}`, token),
      call(app, "delete", `/api/comments/${COMMENT_ID}`, token),
    ]);
    expect(first.status).toBe(204);
    expect(second.status).toBe(204);
    expect(decrement).toHaveBeenCalledTimes(1);
  });

  it("does not lower the count when the comment was already gone", async () => {
    mockUser({ role: "user", banned: false });
    mockStoredComment(ME);
    vi.spyOn(Comment, "deleteOne").mockResolvedValue({
      acknowledged: true,
      deletedCount: 0,
    } as never);
    const decrement = vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`, token);
    expect(res.status).toBe(204);
    expect(decrement).not.toHaveBeenCalled();
  });

  it("returns 404 for a comment that does not exist", async () => {
    mockUser({ role: "user", banned: false });
    const commentChain: Record<string, unknown> = {};
    commentChain.select = () => commentChain;
    commentChain.lean = () => Promise.resolve(null);
    vi.spyOn(Comment, "findById").mockImplementation((() => commentChain) as never);
    const res = await call(app, "delete", `/api/comments/${COMMENT_ID}`, token);
    expect(res.status).toBe(404);
  });
});
