import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Bookmark } from "../models/Bookmark.js";
import { Comment } from "../models/Comment.js";
import { Follow } from "../models/Follow.js";
import { Like } from "../models/Like.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { PostView } from "../models/PostView.js";
import { Report } from "../models/Report.js";
import { User } from "../models/User.js";
import { cleanupDeletedPost, removePost } from "../services/moderationService.js";
import * as unreadCounts from "../services/unreadCounts.js";
import { signAccessToken } from "../utils/tokens.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();

function chain<T>(value: T) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

interface StoredRow {
  _id: mongoose.Types.ObjectId;
  post: string;
}

function makeRows(postId: string, count: number): StoredRow[] {
  return Array.from({ length: count }, () => ({ _id: oid(), post: postId }));
}

function mockBatchedModel(
  model: { find: (...args: never[]) => unknown; deleteMany: (...args: never[]) => unknown },
  name: string,
  rows: StoredRow[],
  events: string[],
) {
  const findSpy = vi.spyOn(model, "find").mockImplementation(((filter: { post?: string }) => {
    events.push(`${name}:find`);
    let limit = rows.length;
    const q: Record<string, unknown> = {
      select: () => q,
      limit: (n: number) => {
        limit = n;
        return q;
      },
      lean: () =>
        Promise.resolve(
          rows
            .filter((r) => String(r.post) === String(filter.post))
            .slice(0, limit)
            .map((r) => ({ _id: r._id })),
        ),
    };
    return q;
  }) as never);

  const deleteSpy = vi.spyOn(model, "deleteMany").mockImplementation(((filter: {
    post?: string;
    _id?: { $in: mongoose.Types.ObjectId[] };
  }) => {
    events.push(`${name}:deleteMany`);
    if (filter._id?.$in) {
      const doomed = new Set(filter._id.$in.map(String));
      for (let i = rows.length - 1; i >= 0; i--) {
        if (doomed.has(String(rows[i]!._id))) rows.splice(i, 1);
      }
    } else if (filter.post) {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (String(rows[i]!.post) === String(filter.post)) rows.splice(i, 1);
      }
    }
    return Promise.resolve({ deletedCount: 0 });
  }) as never);

  return { findSpy, deleteSpy };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("batched background post cleanup (#1129)", () => {
  it("deletes the post first, returns before background batches finish, and clears leftover rows under a fake clock", async () => {
    vi.useFakeTimers();

    const postId = oid().toString();
    const authorId = oid();
    const events: string[] = [];

    const notifications = makeRows(postId, 600);
    const comments = makeRows(postId, 50);
    const likes = makeRows(postId, 1200);
    const bookmarks = makeRows(postId, 20);
    const views = makeRows(postId, 10);

    const deleteOne = vi.fn().mockImplementation(async () => {
      events.push("Post:deleteOne");
    });
    vi.spyOn(Post, "findById").mockReturnValue({
      select: () => Promise.resolve({ _id: postId, imageUrl: null, author: authorId, deleteOne }),
    } as never);
    vi.spyOn(Report, "updateMany").mockImplementation((() => {
      events.push("Report:updateMany");
      return Promise.resolve({});
    }) as never);
    vi.spyOn(User, "updateOne").mockImplementation((() => {
      events.push("User:updateOne");
      return Promise.resolve({});
    }) as never);

    const notifSpies = mockBatchedModel(Notification, "Notification", notifications, events);
    mockBatchedModel(Comment, "Comment", comments, events);
    const likeSpies = mockBatchedModel(Like, "Like", likes, events);
    mockBatchedModel(Bookmark, "Bookmark", bookmarks, events);
    mockBatchedModel(PostView, "PostView", views, events);
    const invalidateSpy = vi.spyOn(unreadCounts, "invalidateUnread").mockResolvedValue(undefined);

    await removePost(postId, "admin-1");

    // The post itself is removed first, before any related rows are touched, and removePost
    // returns while the remaining background batches are still scheduled.
    expect(events[0]).toBe("Post:deleteOne");
    expect(events.indexOf("Post:deleteOne")).toBeLessThan(events.indexOf("Notification:find"));
    expect(likes.length).toBeGreaterThan(0);

    // Every deleteMany call handles at most one batch, never an unbounded { post: postId } sweep.
    for (const call of likeSpies.deleteSpy.mock.calls as unknown[][]) {
      const arg = call[0] as { post?: string; _id?: { $in: unknown[] } };
      expect(arg.post).toBeUndefined();
      expect(arg._id?.$in.length).toBeLessThanOrEqual(500);
    }

    // All leftover rows are removed within a short time.
    await vi.advanceTimersByTimeAsync(1_000);

    expect(notifications).toHaveLength(0);
    expect(comments).toHaveLength(0);
    expect(likes).toHaveLength(0);
    expect(bookmarks).toHaveLength(0);
    expect(views).toHaveLength(0);
    expect(notifSpies.deleteSpy).toHaveBeenCalledTimes(2);
    expect(likeSpies.deleteSpy).toHaveBeenCalledTimes(3);
    expect(invalidateSpy).toHaveBeenCalledWith("notifications", authorId);
  });

  it("can be repeated safely after a partial failure without leaving orphan rows", async () => {
    const postId = oid().toString();
    const authorId = oid();
    const events: string[] = [];

    const notifications = makeRows(postId, 700);
    const comments = makeRows(postId, 30);
    const likes = makeRows(postId, 1200);
    const bookmarks = makeRows(postId, 20);
    const views = makeRows(postId, 10);

    mockBatchedModel(Notification, "Notification", notifications, events);
    mockBatchedModel(Comment, "Comment", comments, events);
    const likeSpies = mockBatchedModel(Like, "Like", likes, events);
    mockBatchedModel(Bookmark, "Bookmark", bookmarks, events);
    mockBatchedModel(PostView, "PostView", views, events);
    vi.spyOn(unreadCounts, "invalidateUnread").mockResolvedValue(undefined);

    const originalLikeDelete = likeSpies.deleteSpy.getMockImplementation()!;
    let likeCalls = 0;
    likeSpies.deleteSpy.mockImplementation(((filter: unknown) => {
      likeCalls += 1;
      if (likeCalls === 2) return Promise.reject(new Error("timed out"));
      return (originalLikeDelete as (arg: unknown) => unknown)(filter);
    }) as never);

    await expect(cleanupDeletedPost(postId, authorId, { pauseMs: 0 })).rejects.toThrow("timed out");
    expect(notifications).toHaveLength(0);
    expect(comments).toHaveLength(0);
    expect(likes).toHaveLength(700);
    expect(bookmarks).toHaveLength(20);
    expect(views).toHaveLength(10);

    // Repeating finishes the remaining batches and is a no-op on a third run.
    await cleanupDeletedPost(postId, authorId, { pauseMs: 0 });
    expect(likes).toHaveLength(0);
    expect(bookmarks).toHaveLength(0);
    expect(views).toHaveLength(0);

    const callsBeforeNoop = likeSpies.deleteSpy.mock.calls.length;
    await cleanupDeletedPost(postId, authorId, { pauseMs: 0 });
    expect(likeSpies.deleteSpy.mock.calls.length).toBe(callsBeforeNoop);
  });

  it("never returns notifications that link to a missing post", async () => {
    const me = oid();
    const actor = oid();
    const keptPost = oid();
    const deletedPost = oid();
    const token = signAccessToken(me.toString());

    vi.spyOn(User, "findById").mockReturnValue(
      chain({ _id: me, username: "viewer", role: "user", banned: false }),
    );
    vi.spyOn(Notification, "find").mockReturnValue(
      chain([
        {
          _id: oid(),
          type: "follow",
          actor: { _id: actor, username: "alice" },
          post: null,
          read: false,
          createdAt: new Date("2026-01-03T00:00:00.000Z"),
        },
        {
          _id: oid(),
          type: "like",
          actor: { _id: actor, username: "alice" },
          post: deletedPost,
          read: false,
          createdAt: new Date("2026-01-02T00:00:00.000Z"),
        },
        {
          _id: oid(),
          type: "comment",
          actor: { _id: actor, username: "alice" },
          post: keptPost,
          read: true,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ]),
    );
    vi.spyOn(Post, "find").mockReturnValue(chain([{ _id: keptPost }]));

    const res = await request(app)
      .get("/api/notifications")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.map((n: { postId: string | null }) => n.postId)).toEqual([
      null,
      keptPost.toString(),
    ]);
  });

  it("filters orphan post views in GET /api/insights by checking that the post exists", async () => {
    const me = oid();
    const token = signAccessToken(me.toString());

    vi.spyOn(User, "findById").mockReturnValue(
      chain({
        _id: me,
        username: "creator",
        role: "user",
        banned: false,
        plusUntil: new Date(Date.now() + 86_400_000),
      }),
    );
    vi.spyOn(Post, "aggregate").mockResolvedValue([] as never);
    const viewAgg = vi.spyOn(PostView, "aggregate").mockResolvedValue([] as never);
    vi.spyOn(Follow, "countDocuments").mockResolvedValue(0 as never);
    vi.spyOn(Post, "find").mockReturnValue(chain([]));

    const res = await request(app).get("/api/insights").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    const pipeline = viewAgg.mock.calls[0]![0] as unknown as Array<Record<string, unknown>>;
    expect(pipeline).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          $lookup: expect.objectContaining({
            from: Post.collection.name,
            localField: "post",
            foreignField: "_id",
          }),
        }),
        expect.objectContaining({
          $match: expect.objectContaining({ "postDoc.0": { $exists: true } }),
        }),
      ]),
    );
  });
});
