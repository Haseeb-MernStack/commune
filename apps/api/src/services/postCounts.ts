import type { mongo } from "mongoose";
import type { Db } from "../migrations/runner.js";

/** How many posts are read and counted per round of queries. */
export const COUNT_CHECK_BATCH = 500;
/** Pause between rounds, so a run does not use up the operations of a free cluster. */
export const COUNT_CHECK_PAUSE_MS = 200;
/** How long a like or comment that is being saved right now gets to reach its post's count. */
export const COUNT_CHECK_SETTLE_MS = 1000;

interface StoredCounts {
  _id: mongo.ObjectId;
  likeCount?: number | null;
  commentCount?: number | null;
}

interface Difference {
  post: StoredCounts;
  likes: number;
  comments: number;
  /** How far the stored counts are off: real minus stored. */
  likesOff: number;
  commentsOff: number;
}

export interface PostCountsOptions {
  db: Db;
  /** Write the right numbers. Without it nothing is changed. */
  fix?: boolean;
  batchSize?: number;
  pauseMs?: number;
  settleMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface PostCountsResult {
  checked: number;
  /** Posts with at least one wrong count. */
  different: number;
  wrongLikes: number;
  wrongComments: number;
  fixed: number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Compares `likeCount` and `commentCount` of every post with the likes and comments that exist
 * (#1126), and with `fix` writes the right numbers.
 *
 * Both counts are raised by a second write after the like or comment is saved, so a wrong number
 * can also mean "not finished yet". A post that looks wrong is therefore read again after
 * `settleMs`, and only counts as different when it is off by the same amount. A repair is skipped
 * when the stored count has changed since it was read, so it never overwrites a newer number; the
 * next run looks at that post again.
 *
 * Returns totals only: no ids, names or text.
 */
export async function checkPostCounts(options: PostCountsOptions): Promise<PostCountsResult> {
  const {
    db,
    fix = false,
    batchSize = COUNT_CHECK_BATCH,
    pauseMs = COUNT_CHECK_PAUSE_MS,
    settleMs = COUNT_CHECK_SETTLE_MS,
    sleep = wait,
  } = options;
  const posts = db.collection<StoredCounts>("posts");
  const result: PostCountsResult = {
    checked: 0,
    different: 0,
    wrongLikes: 0,
    wrongComments: 0,
    fixed: 0,
  };

  const readPosts = (filter: mongo.Filter<StoredCounts>) =>
    posts
      .find(filter, { projection: { likeCount: 1, commentCount: 1 } })
      .sort({ _id: 1 })
      .limit(batchSize)
      .toArray();

  let last: mongo.ObjectId | null = null;
  for (;;) {
    const batch: StoredCounts[] = await readPosts(last ? { _id: { $gt: last } } : {});
    if (batch.length === 0) break;
    result.checked += batch.length;
    last = batch[batch.length - 1]!._id;

    const suspects = await findDifferences(db, batch);
    if (suspects.length > 0) {
      await sleep(settleMs);
      const before = new Map(suspects.map((d) => [String(d.post._id), d]));
      const again = await readPosts({ _id: { $in: suspects.map((d) => d.post._id) } });
      const wrong = (await findDifferences(db, again)).filter((d) => {
        const first = before.get(String(d.post._id));
        return first?.likesOff === d.likesOff && first.commentsOff === d.commentsOff;
      });

      result.different += wrong.length;
      result.wrongLikes += wrong.filter((d) => d.likesOff !== 0).length;
      result.wrongComments += wrong.filter((d) => d.commentsOff !== 0).length;
      if (fix && wrong.length > 0) {
        const written = await posts.bulkWrite(
          wrong.map(({ post, likes, comments }) => ({
            updateOne: {
              // `null` also matches a post that does not have the field yet.
              filter: {
                _id: post._id,
                likeCount: post.likeCount ?? null,
                commentCount: post.commentCount ?? null,
              },
              update: { $set: { likeCount: likes, commentCount: comments } },
            },
          })),
          { ordered: false },
        );
        result.fixed += written.modifiedCount;
      }
    }

    if (batch.length < batchSize) break;
    await sleep(pauseMs);
  }
  return result;
}

/** The posts of one batch whose stored counts are not the real ones. */
async function findDifferences(db: Db, posts: StoredCounts[]): Promise<Difference[]> {
  const ids = posts.map((p) => p._id);
  const [likes, comments] = await Promise.all([
    countByPost(db, "likes", ids),
    countByPost(db, "comments", ids),
  ]);
  return posts
    .map((post) => {
      const realLikes = likes.get(String(post._id)) ?? 0;
      const realComments = comments.get(String(post._id)) ?? 0;
      return {
        post,
        likes: realLikes,
        comments: realComments,
        likesOff: realLikes - (post.likeCount ?? 0),
        commentsOff: realComments - (post.commentCount ?? 0),
      };
    })
    .filter((d) => d.likesOff !== 0 || d.commentsOff !== 0);
}

/** How many rows of `collection` each of these posts has. Served by the `{ post, ... }` index. */
async function countByPost(db: Db, collection: "likes" | "comments", ids: mongo.ObjectId[]) {
  const rows = await db
    .collection(collection)
    .aggregate<{
      _id: mongo.ObjectId;
      n: number;
    }>([{ $match: { post: { $in: ids } } }, { $group: { _id: "$post", n: { $sum: 1 } } }])
    .toArray();
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

/**
 * What the script prints when it fails. The message of a database error can quote the command, and
 * with it post ids, so only its name and code are used.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return "The check failed.";
  const { code } = err as { code?: unknown };
  return `The check failed: ${err.name}${typeof code === "number" ? ` (code ${code})` : ""}`;
}

/** What the script prints. Totals only, so the output is safe to keep in a job's log. */
export function describePostCounts(result: PostCountsResult, fix: boolean): string[] {
  const { checked, different, wrongLikes, wrongComments, fixed } = result;
  const lines = [
    `Posts checked: ${checked}`,
    `Posts with a wrong count: ${different} (likes: ${wrongLikes}, comments: ${wrongComments})`,
  ];
  if (fix) {
    lines.push(`Posts repaired: ${fixed}`);
    if (fixed < different) {
      lines.push(`Changed during the run and left alone: ${different - fixed}. Run it again.`);
    }
  } else if (different > 0) {
    lines.push("Nothing was changed. Run again with -- --fix to repair them.");
  }
  return lines;
}
