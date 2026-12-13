import type { mongo } from "mongoose";
import type { Db } from "./runner.js";

/** How many distinct posts are checked per round of queries. */
const BATCH = 500;

/**
 * Deletes the view rows of posts that no longer exist (#685).
 *
 * Deleting a post used to leave its `postviews` rows behind, and the Insights daily chart counts
 * every row of the author, so deleted posts kept showing up there until the 90-day TTL removed
 * them. Posts are now deleted together with their views; this clears the rows left from before.
 *
 * Safe to run more than once and on a live database: it only deletes rows whose post is gone, a
 * batch of posts at a time, and a second run finds none.
 */
export async function up(db: Db): Promise<void> {
  const views = db.collection("postviews");
  const posts = db.collection("posts");

  let batch: mongo.ObjectId[] = [];
  const flush = async () => {
    if (batch.length === 0) return;
    const existing = await posts
      .find({ _id: { $in: batch } }, { projection: { _id: 1 } })
      .toArray();
    const kept = new Set(existing.map((p) => String(p._id)));
    const gone = batch.filter((id) => !kept.has(String(id)));
    if (gone.length > 0) await views.deleteMany({ post: { $in: gone } });
    batch = [];
  };

  for await (const row of views.aggregate<{ _id: mongo.ObjectId }>([
    { $group: { _id: "$post" } },
  ])) {
    batch.push(row._id);
    if (batch.length >= BATCH) await flush();
  }
  await flush();
}
