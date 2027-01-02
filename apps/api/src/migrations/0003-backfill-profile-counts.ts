import type { mongo } from "mongoose";
import type { Db } from "./runner.js";

/** How many users are recounted per round of queries. */
const BATCH = 500;

/**
 * Fills in `followerCount`, `followingCount` and `postCount` on every user (#403).
 *
 * Profiles used to count follows and posts on every view. They now read these three fields,
 * which the follow, post and removal code keeps up to date, so users that already exist need the
 * right numbers once.
 *
 * Safe to run more than once: each run counts from the follows and posts themselves and sets the
 * three fields to what it found (zero when there is nothing), so a second run changes nothing
 * unless the data changed. It goes a batch of users at a time and never leaves a user at a
 * wrong number for longer than one batch.
 */
export async function up(db: Db): Promise<void> {
  const users = db.collection("users");
  const follows = db.collection("follows");
  const posts = db.collection("posts");

  const countBy = async (
    collection: ReturnType<Db["collection"]>,
    field: string,
    ids: mongo.ObjectId[],
  ) => {
    const rows = await collection
      .aggregate<{
        _id: mongo.ObjectId;
        n: number;
      }>([{ $match: { [field]: { $in: ids } } }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }])
      .toArray();
    return new Map(rows.map((r) => [String(r._id), r.n]));
  };

  let batch: mongo.ObjectId[] = [];
  const flush = async () => {
    if (batch.length === 0) return;
    const [followers, following, authored] = await Promise.all([
      countBy(follows, "following", batch),
      countBy(follows, "follower", batch),
      countBy(posts, "author", batch),
    ]);
    await users.bulkWrite(
      batch.map((id) => ({
        updateOne: {
          filter: { _id: id },
          update: {
            $set: {
              followerCount: followers.get(String(id)) ?? 0,
              followingCount: following.get(String(id)) ?? 0,
              postCount: authored.get(String(id)) ?? 0,
            },
          },
        },
      })),
      { ordered: false },
    );
    batch = [];
  };

  for await (const user of users.find({}, { projection: { _id: 1 } })) {
    batch.push(user._id as mongo.ObjectId);
    if (batch.length >= BATCH) await flush();
  }
  await flush();
}
