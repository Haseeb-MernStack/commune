import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCommentSchema } from "@commune/shared";
import { createApp } from "../app.js";
import { Comment } from "../models/Comment.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const OTHER = "507f1f77bcf86cd799439099";
const POST_ID = "507f1f77bcf86cd799439012";
const COMMENT_ID = "507f1f77bcf86cd799439013";
const token = signAccessToken(ME);

afterEach(() => {
  vi.restoreAllMocks();
});

function mockAccount(role: "user" | "admin" = "user") {
  vi.spyOn(User, "findById").mockImplementation((() => ({
    select: () => ({ lean: () => Promise.resolve({ role, banned: false }) }),
  })) as never);
}

function mockStoredComment(author: string, content = "old comment", editedAt: Date | null = null) {
  const authorId = new mongoose.Types.ObjectId(author);
  const postId = new mongoose.Types.ObjectId(POST_ID);
  const commentId = new mongoose.Types.ObjectId(COMMENT_ID);
  const createdAt = new Date("2026-01-01T00:00:00.000Z");
  let calls = 0;

  vi.spyOn(Comment, "findById").mockImplementation((() => {
    // First lookup: the stored comment. Second (after saving): the comment with its author filled in.
    const first = calls++ === 0;
    const row = first
      ? { _id: commentId, author: authorId, content }
      : {
          _id: commentId,
          post: postId,
          author: { _id: authorId, username: "sam", createdAt },
          content,
          createdAt,
          editedAt,
        };
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.populate = () => chain;
    chain.lean = () => Promise.resolve(row);
    return chain;
  }) as never);
}

function mockMissingComment() {
  vi.spyOn(Comment, "findById").mockImplementation((() => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.populate = () => chain;
    chain.lean = () => Promise.resolve(null);
    return chain;
  }) as never);
}

describe("createCommentSchema", () => {
  it("trims the text and enforces the 1-300 character limit", () => {
    expect(createCommentSchema.parse({ content: "  hi  " }).content).toBe("hi");
    expect(createCommentSchema.safeParse({ content: "   " }).success).toBe(false);
    expect(createCommentSchema.safeParse({ content: "x".repeat(301) }).success).toBe(false);
    expect(createCommentSchema.safeParse({ content: "x".repeat(300) }).success).toBe(true);
    expect(createCommentSchema.safeParse({}).success).toBe(false);
  });
});

describe("PATCH /api/comments/:id", () => {
  it("requires a login", async () => {
    const res = await call(app, "patch", `/api/comments/${COMMENT_ID}`).send({ content: "new" });
    expect(res.status).toBe(401);
  });

  it("rejects an invalid comment id", async () => {
    mockAccount();
    const res = await call(app, "patch", "/api/comments/not-an-id", token).send({ content: "new" });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid, empty, or over-limit body", async () => {
    mockAccount();
    const badType = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: 5,
    });
    expect(badType.status).toBe(400);

    const empty = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: "   ",
    });
    expect(empty.status).toBe(400);

    const tooLong = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: "x".repeat(301),
    });
    expect(tooLong.status).toBe(400);
  });

  it("returns 404 when the comment does not exist", async () => {
    mockAccount();
    mockMissingComment();
    const res = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: "updated",
    });
    expect(res.status).toBe(404);
  });

  it("does not let another user edit someone else's comment", async () => {
    mockAccount("user");
    mockStoredComment(OTHER);
    const update = vi.spyOn(Comment, "updateOne");
    const res = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: "mine now",
    });
    expect(res.status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it("does not let an admin edit someone else's comment", async () => {
    mockAccount("admin");
    mockStoredComment(OTHER);
    const update = vi.spyOn(Comment, "updateOne");
    const res = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: "admin edit",
    });
    expect(res.status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it("saves new text, marks editedAt, and leaves post count and comment order untouched", async () => {
    mockAccount();
    mockStoredComment(ME, "old comment", new Date("2026-01-01T00:05:00.000Z"));
    const updateComment = vi.spyOn(Comment, "updateOne").mockResolvedValue({} as never);
    const updatePost = vi.spyOn(Post, "updateOne");

    const res = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: " better ",
    });

    expect(res.status).toBe(200);
    expect(updateComment).toHaveBeenCalledTimes(1);
    const [filter, change] = updateComment.mock.calls[0] as unknown as [
      { _id: string },
      { $set: { content: string; editedAt: Date } },
    ];
    expect(filter).toEqual({ _id: COMMENT_ID });
    expect(change.$set.content).toBe("better");
    expect(change.$set.editedAt).toBeInstanceOf(Date);
    expect(updatePost).not.toHaveBeenCalled();
    expect(res.body.id).toBe(COMMENT_ID);
    expect(res.body.createdAt).toBe("2026-01-01T00:00:00.000Z");
    expect(res.body.editedAt).toEqual(expect.any(String));
  });

  it("does not mark a comment as edited when the text is unchanged", async () => {
    mockAccount();
    mockStoredComment(ME, "same", null);
    const update = vi.spyOn(Comment, "updateOne");

    const res = await call(app, "patch", `/api/comments/${COMMENT_ID}`, token).send({
      content: "  same  ",
    });

    expect(res.status).toBe(200);
    expect(update).not.toHaveBeenCalled();
    expect(res.body.editedAt).toBeNull();
  });
});
