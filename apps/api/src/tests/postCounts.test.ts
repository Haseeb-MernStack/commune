import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../migrations/runner.js";
import { checkPostCounts, describeError, describePostCounts } from "../services/postCounts.js";

type Id = mongoose.Types.ObjectId;
interface PostRow {
  _id: Id;
  likeCount?: number;
  commentCount?: number;
}
interface Data {
  posts: PostRow[];
  likes: { post: Id }[];
  comments: { post: Id }[];
}

const oid = () => new mongoose.Types.ObjectId();
const rows = (post: Id, n: number) => Array.from({ length: n }, () => ({ post }));

/**
 * Just enough of a database for the check: posts, likes and comments in memory. `reads` holds the
 * number of posts each read returned.
 */
function fakeDb(data: Data) {
  const reads: number[] = [];
  const bulkWrite = vi.fn(
    async (
      ops: {
        updateOne: {
          filter: { _id: Id; likeCount: number | null; commentCount: number | null };
          update: { $set: { likeCount: number; commentCount: number } };
        };
      }[],
    ) => {
      let modifiedCount = 0;
      for (const { updateOne } of ops) {
        const { filter, update } = updateOne;
        const row = data.posts.find(
          (p) =>
            p._id.equals(filter._id) &&
            (p.likeCount ?? null) === filter.likeCount &&
            (p.commentCount ?? null) === filter.commentCount,
        );
        if (!row) continue;
        Object.assign(row, update.$set);
        modifiedCount += 1;
      }
      return { modifiedCount };
    },
  );
  const db = {
    collection: (name: keyof Data) => ({
      find: (filter: { _id?: { $gt?: Id; $in?: Id[] } }) => ({
        sort: () => ({
          limit: (n: number) => ({
            toArray: async () => {
              const { $gt, $in } = filter._id ?? {};
              const found = data.posts
                .filter((p) => !$gt || String(p._id) > String($gt))
                .filter((p) => !$in || $in.some((id) => id.equals(p._id)))
                .sort((a, b) => (String(a._id) < String(b._id) ? -1 : 1))
                .slice(0, n)
                .map((p) => ({ ...p }));
              reads.push(found.length);
              return found;
            },
          }),
        }),
      }),
      aggregate: (stages: [{ $match: { post: { $in: Id[] } } }]) => ({
        toArray: async () =>
          stages[0].$match.post.$in
            .map((id) => ({
              _id: id,
              n: (data[name] as { post: Id }[]).filter((r) => r.post.equals(id)).length,
            }))
            .filter((r) => r.n > 0),
      }),
      bulkWrite,
    }),
  };
  return { db: db as unknown as Db, reads, bulkWrite };
}

const noWait = () => Promise.resolve();

describe("checkPostCounts", () => {
  const [right, likesOff, bothOff, old] = [oid(), oid(), oid(), oid()];
  const data = (): Data => ({
    posts: [
      { _id: right, likeCount: 2, commentCount: 1 },
      { _id: likesOff, likeCount: 5, commentCount: 0 },
      { _id: bothOff, likeCount: 0, commentCount: 3 },
      // Made before the counts existed.
      { _id: old },
    ],
    likes: [...rows(right, 2), ...rows(likesOff, 3), ...rows(bothOff, 1), ...rows(old, 1)],
    comments: [...rows(right, 1), ...rows(bothOff, 2)],
  });

  it("reports the differences and changes nothing", async () => {
    const d = data();
    const { db, bulkWrite } = fakeDb(d);

    const result = await checkPostCounts({ db, sleep: noWait });

    expect(result).toEqual({
      checked: 4,
      different: 3,
      wrongLikes: 3,
      wrongComments: 1,
      fixed: 0,
    });
    expect(bulkWrite).not.toHaveBeenCalled();
    expect(d.posts).toEqual(data().posts);
  });

  it("writes the right numbers with fix, and finds nothing on the next run", async () => {
    const d = data();
    const { db, bulkWrite } = fakeDb(d);

    expect((await checkPostCounts({ db, fix: true, sleep: noWait })).fixed).toBe(3);
    expect(d.posts).toEqual([
      { _id: right, likeCount: 2, commentCount: 1 },
      { _id: likesOff, likeCount: 3, commentCount: 0 },
      { _id: bothOff, likeCount: 1, commentCount: 2 },
      { _id: old, likeCount: 1, commentCount: 0 },
    ]);

    const second = await checkPostCounts({ db, fix: true, sleep: noWait });
    expect(second).toMatchObject({ checked: 4, different: 0, fixed: 0 });
    expect(bulkWrite).toHaveBeenCalledTimes(1);
  });

  it("goes through the posts in batches with a pause in between", async () => {
    const posts = Array.from({ length: 5 }, () => ({ _id: oid(), likeCount: 0, commentCount: 0 }));
    const { db, reads } = fakeDb({ posts, likes: [], comments: [] });
    const sleep = vi.fn(noWait);

    const result = await checkPostCounts({ db, batchSize: 2, pauseMs: 7, sleep });

    expect(result.checked).toBe(5);
    expect(reads).toEqual([2, 2, 1]);
    expect(sleep.mock.calls).toEqual([[7], [7]]);
  });

  it("does not report a like whose count is still being written", async () => {
    const post = { _id: oid(), likeCount: 0, commentCount: 0 };
    const { db, bulkWrite } = fakeDb({ posts: [post], likes: rows(post._id, 1), comments: [] });
    // The like is saved; the count follows while the check waits.
    const sleep = vi.fn(async () => {
      post.likeCount += 1;
    });

    const result = await checkPostCounts({ db, fix: true, settleMs: 9, sleep });

    expect(sleep.mock.calls).toEqual([[9]]);
    expect(result.different).toBe(0);
    expect(bulkWrite).not.toHaveBeenCalled();
  });

  it("still finds a wrong count on a post that gets a like during the check", async () => {
    const post = { _id: oid(), likeCount: 0, commentCount: 0 };
    const likes = rows(post._id, 2);
    const { db } = fakeDb({ posts: [post], likes, comments: [] });
    const sleep = async () => {
      likes.push({ post: post._id });
      post.likeCount += 1;
    };

    const result = await checkPostCounts({ db, fix: true, sleep });

    expect(result).toMatchObject({ different: 1, fixed: 1 });
    expect(post.likeCount).toBe(3);
  });

  it("does not overwrite a count that changed right before the repair", async () => {
    const post = { _id: oid(), likeCount: 0, commentCount: 0 };
    const likes = rows(post._id, 2);
    const { db, bulkWrite } = fakeDb({ posts: [post], likes, comments: [] });
    const write = bulkWrite.getMockImplementation()!;
    bulkWrite.mockImplementationOnce((ops) => {
      likes.push({ post: post._id });
      post.likeCount += 1;
      return write(ops);
    });

    const result = await checkPostCounts({ db, fix: true, sleep: noWait });

    expect(result).toMatchObject({ different: 1, fixed: 0 });
    expect(post.likeCount).toBe(1);
    // The next run repairs it.
    expect((await checkPostCounts({ db, fix: true, sleep: noWait })).fixed).toBe(1);
    expect(post.likeCount).toBe(3);
  });
});

describe("describePostCounts", () => {
  const result = { checked: 40, different: 3, wrongLikes: 2, wrongComments: 1, fixed: 0 };

  it("says how to repair the differences when nothing was changed", () => {
    expect(describePostCounts(result, false)).toEqual([
      "Posts checked: 40",
      "Posts with a wrong count: 3 (likes: 2, comments: 1)",
      "Nothing was changed. Run again with -- --fix to repair them.",
    ]);
  });

  it("says how many were repaired and how many were left alone", () => {
    expect(describePostCounts({ ...result, fixed: 2 }, true)).toEqual([
      "Posts checked: 40",
      "Posts with a wrong count: 3 (likes: 2, comments: 1)",
      "Posts repaired: 2",
      "Changed during the run and left alone: 1. Run it again.",
    ]);
  });
});

describe("describeError", () => {
  it("names the error without its message, which can hold post ids", () => {
    const id = String(oid());
    const err = Object.assign(new Error(`not authorized to execute command { _id: ${id} }`), {
      name: "MongoServerError",
      code: 13,
    });

    expect(describeError(err)).toBe("The check failed: MongoServerError (code 13)");
    expect(describeError(new Error(id))).toBe("The check failed: Error");
    expect(describeError(id)).toBe("The check failed.");
  });
});
