import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bookmark } from "../models/Bookmark.js";
import { Comment } from "../models/Comment.js";
import { Like } from "../models/Like.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { PostView } from "../models/PostView.js";
import { Report } from "../models/Report.js";
import { User } from "../models/User.js";
import { REMOVE_POSTS_BATCH, removePost, removePosts } from "../services/moderationService.js";

type Row = { _id: mongoose.Types.ObjectId; imageUrl: string | null };

const ids = (n: number) => Array.from({ length: n }, () => new mongoose.Types.ObjectId());

/** Post.find stand-in that answers from `stored`, like the database would. */
function mockPosts(stored: Row[]) {
  return vi.spyOn(Post, "find").mockImplementation(((filter: {
    _id: { $in: mongoose.Types.ObjectId[] };
  }) => {
    const wanted = new Set(filter._id.$in.map(String));
    const rows = stored.filter((p) => wanted.has(String(p._id)));
    const q = { select: () => q, lean: () => Promise.resolve(rows) };
    return q;
  }) as never);
}

type Spy = ReturnType<typeof vi.fn>;
let related: Spy[];
let deletePosts: Spy;

beforeEach(() => {
  const emptyFind = () => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "limit"]) q[m] = () => q;
    q.lean = () => Promise.resolve([]);
    return q as never;
  };
  related = [
    vi.spyOn(Comment, "deleteMany").mockResolvedValue({} as never),
    vi.spyOn(Like, "deleteMany").mockResolvedValue({} as never),
    vi.spyOn(Bookmark, "deleteMany").mockResolvedValue({} as never),
    vi.spyOn(Notification, "deleteMany").mockResolvedValue({} as never),
    vi.spyOn(PostView, "deleteMany").mockResolvedValue({} as never),
    vi.spyOn(Report, "updateMany").mockResolvedValue({} as never),
  ] as unknown as Spy[];
  for (const model of [Comment, Like, Bookmark, Notification, PostView]) {
    vi.spyOn(model, "find").mockImplementation(emptyFind);
  }
  deletePosts = vi.spyOn(Post, "deleteMany").mockResolvedValue({} as never) as unknown as Spy;
  vi.spyOn(Post, "distinct").mockResolvedValue([] as never);
  vi.spyOn(User, "distinct").mockResolvedValue([] as never);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("removePosts (#416)", () => {
  it("removes 250 posts in three rounds of queries, not one per post", async () => {
    const posts = ids(250).map((_id) => ({ _id, imageUrl: null }));
    const find = mockPosts(posts);

    await removePosts(posts.map((p) => p._id));

    const rounds = Math.ceil(250 / REMOVE_POSTS_BATCH);
    expect(find).toHaveBeenCalledTimes(rounds);
    for (const spy of related) expect(spy).toHaveBeenCalledTimes(rounds);
    expect(deletePosts).toHaveBeenCalledTimes(rounds);
    const removed = deletePosts.mock.calls.flatMap(
      (c: unknown[]) => (c[0] as { _id: { $in: unknown[] } })._id.$in,
    );
    expect(removed.map(String).sort()).toEqual(posts.map((p) => String(p._id)).sort());
  });

  it("removes comments, likes, bookmarks, notifications and views of the batch and resolves open reports", async () => {
    const [a, b] = ids(2) as [mongoose.Types.ObjectId, mongoose.Types.ObjectId];
    mockPosts([
      { _id: a, imageUrl: null },
      { _id: b, imageUrl: null },
    ]);

    await removePosts([a, b], "admin-1");

    for (const spy of related.slice(0, 5)) {
      expect(spy).toHaveBeenCalledWith({ post: { $in: [a, b] } });
    }
    expect(related[5]).toHaveBeenCalledWith(
      { post: { $in: [a, b] }, status: "open" },
      { $set: expect.objectContaining({ status: "resolved", resolvedBy: "admin-1" }) },
    );
  });

  it("checks whether the images of a batch are still used with two queries", async () => {
    const posts = ids(3).map((_id, i) => ({ _id, imageUrl: `/uploads/${"a".repeat(31)}${i}.jpg` }));
    mockPosts(posts);
    const inPosts = vi.spyOn(Post, "distinct").mockResolvedValue([] as never);
    const inUsers = vi.spyOn(User, "distinct").mockResolvedValue([] as never);

    await removePosts(posts.map((p) => p._id));

    expect(inPosts).toHaveBeenCalledTimes(1);
    expect(inUsers).toHaveBeenCalledTimes(1);
  });

  it("finishes the job when it is run again after stopping partway", async () => {
    const posts = ids(3).map((_id) => ({ _id, imageUrl: null }));
    const stored = [...posts];
    mockPosts(stored);
    deletePosts.mockRejectedValueOnce(new Error("timed out")).mockImplementation((async () => {
      stored.length = 0;
      return {};
    }) as never);

    await expect(removePosts(posts.map((p) => p._id))).rejects.toThrow("timed out");
    // The posts are still there, so the second run finds and removes them.
    await removePosts(posts.map((p) => p._id));
    expect(deletePosts).toHaveBeenCalledTimes(2);
    expect(stored).toHaveLength(0);

    // A third run has nothing left to do and does not fail.
    await expect(removePosts(posts.map((p) => p._id))).resolves.toBeUndefined();
    expect(deletePosts).toHaveBeenCalledTimes(2);
  });

  it("does nothing for an empty list", async () => {
    const find = mockPosts([]);
    await removePosts([]);
    expect(find).not.toHaveBeenCalled();
  });
});

describe("removePost (#685)", () => {
  it("removes the post's views with it, so Insights stops counting them", async () => {
    vi.useFakeTimers();
    const id = new mongoose.Types.ObjectId().toString();
    const viewRowId = new mongoose.Types.ObjectId();
    const deleteOne = vi.fn().mockResolvedValue({});
    vi.spyOn(Post, "findById").mockReturnValue({
      select: () => Promise.resolve({ imageUrl: null, deleteOne }),
    } as never);
    let viewRows = [{ _id: viewRowId }];
    vi.spyOn(PostView, "find").mockImplementation((() => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "limit"]) q[m] = () => q;
      q.lean = () => Promise.resolve(viewRows);
      return q;
    }) as never);
    vi.spyOn(PostView, "deleteMany").mockImplementation((() => {
      viewRows = [];
      return Promise.resolve({ deletedCount: 1 });
    }) as never);

    await removePost(id);
    await vi.runAllTimersAsync();

    expect(deleteOne).toHaveBeenCalledOnce();
    expect(PostView.deleteMany).toHaveBeenCalledWith({ _id: { $in: [viewRowId] } });
  });
});
