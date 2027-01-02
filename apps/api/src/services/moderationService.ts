import type { Types } from "mongoose";
import { clearPublicFeedCache } from "../controllers/publicController.js";
import { Comment } from "../models/Comment.js";
import { invalidateBannedAuthors } from "./bannedAuthors.js";
import { Bookmark } from "../models/Bookmark.js";
import { Like } from "../models/Like.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { PostView } from "../models/PostView.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { Report } from "../models/Report.js";
import { User } from "../models/User.js";
import { runInBackground } from "../utils/background.js";
import { bumpCount } from "./profileCounts.js";
import { invalidateAccount } from "./accountCache.js";
import { disconnectUser } from "./realtime.js";
import { invalidateUnread } from "./unreadCounts.js";
import { deleteUploadIfUnused, deleteUploadsIfUnused } from "./uploadService.js";

/** How many related rows each background batch removes for a deleted post. */
export const POST_CLEANUP_BATCH = 500;
/** Short pause between cleanup batches so large deletions do not starve live queries. */
export const POST_CLEANUP_PAUSE_MS = 25;

export interface CleanupDeletedPostOptions {
  batchSize?: number;
  pauseMs?: number;
}

interface PostRelatedModel {
  find(filter: { post: string }): {
    select(projection: string): {
      limit(n: number): {
        lean(): PromiseLike<Array<{ _id: unknown }>>;
      };
    };
  };
  deleteMany(filter: { _id: { $in: unknown[] } }): PromiseLike<unknown>;
}

async function deletePostRelatedInBatches(
  model: PostRelatedModel,
  postId: string,
  batchSize: number,
  pauseMs: number,
): Promise<number> {
  let deleted = 0;
  while (true) {
    const rows = await model.find({ post: postId }).select("_id").limit(batchSize).lean();
    if (rows.length === 0) return deleted;
    await model.deleteMany({ _id: { $in: rows.map((r) => r._id) } });
    deleted += rows.length;
    if (rows.length < batchSize) return deleted;
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

/**
 * Deletes every row belonging to a removed post (notifications first, then comments, likes,
 * bookmarks, and views) in bounded `_id` batches. Safe to repeat after a partial failure.
 */
export async function cleanupDeletedPost(
  postId: string,
  authorId?: Types.ObjectId | string,
  options: CleanupDeletedPostOptions = {},
): Promise<void> {
  const batchSize = options.batchSize ?? POST_CLEANUP_BATCH;
  const pauseMs = options.pauseMs ?? POST_CLEANUP_PAUSE_MS;

  const deletedNotifications = await deletePostRelatedInBatches(
    Notification,
    postId,
    batchSize,
    pauseMs,
  );
  if (deletedNotifications > 0 && authorId) {
    await invalidateUnread("notifications", authorId);
  }
  const remaining: PostRelatedModel[] = [Comment, Like, Bookmark, PostView];
  for (const model of remaining) {
    await deletePostRelatedInBatches(model, postId, batchSize, pauseMs);
  }
}

/**
 * Deletes a post first so it disappears at once, updates open reports and the author's count,
 * and cleans up related rows (notifications, comments, likes, bookmarks, views) in background
 * batches so posts with many interactions return quickly without timing out.
 * Used both when authors delete their own posts and when admins remove posts.
 */
export async function removePost(postId: string, resolvedBy?: string): Promise<void> {
  const post = await Post.findById(postId).select("imageUrl author");
  if (!post) return;

  await post.deleteOne();
  await Promise.all([
    Report.updateMany(
      { post: postId, status: "open" },
      { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: resolvedBy ?? null } },
    ),
    post.author ? bumpCount(post.author, "postCount", -1) : Promise.resolve(),
    deleteUploadIfUnused(post.imageUrl),
  ]);
  runInBackground(() => cleanupDeletedPost(postId, post.author), `cleanup deleted post ${postId}`);
}

/** How many posts removePosts handles per round of queries. */
export const REMOVE_POSTS_BATCH = 100;

/**
 * removePost for many posts, a batch at a time, so the number of queries does not grow with the
 * number of posts. The posts themselves go last in each batch: if the work stops partway, the
 * remaining posts are still there and running it again finishes the job.
 */
export async function removePosts(
  postIds: (string | Types.ObjectId)[],
  resolvedBy?: string,
): Promise<void> {
  for (let i = 0; i < postIds.length; i += REMOVE_POSTS_BATCH) {
    const posts = await Post.find({ _id: { $in: postIds.slice(i, i + REMOVE_POSTS_BATCH) } })
      .select("imageUrl author")
      .lean();
    if (posts.length === 0) continue;
    const ids = posts.map((p) => p._id);
    await Promise.all([
      Comment.deleteMany({ post: { $in: ids } }),
      Like.deleteMany({ post: { $in: ids } }),
      Bookmark.deleteMany({ post: { $in: ids } }),
      Notification.deleteMany({ post: { $in: ids } }),
      PostView.deleteMany({ post: { $in: ids } }),
      Report.updateMany(
        { post: { $in: ids }, status: "open" },
        { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: resolvedBy ?? null } },
      ),
    ]);
    await Post.deleteMany({ _id: { $in: ids } });
    const perAuthor = new Map<string, number>();
    for (const p of posts)
      perAuthor.set(String(p.author), (perAuthor.get(String(p.author)) ?? 0) + 1);
    await Promise.all(
      [...perAuthor].map(([author, count]) => bumpCount(author, "postCount", -count)),
    );
    await deleteUploadsIfUnused(posts.map((p) => p.imageUrl));
  }
}

/**
 * Suspends an account. Deleting their refresh tokens ends every session: they cannot get a new
 * access token, and requireActive blocks any write with the one they already hold.
 */
export async function banUser(
  userId: string,
  options: { removePosts: boolean; adminId?: string },
): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { banned: true } });
  invalidateAccount(userId);
  await Promise.all([
    invalidateBannedAuthors().then(() => clearPublicFeedCache(true)),
    RefreshToken.deleteMany({ user: userId }),
    disconnectUser(userId), // end live connections now
  ]);

  if (options.removePosts) {
    const posts = await Post.find({ author: userId }).select("_id").lean();
    for (const post of posts) {
      await removePost(post._id.toString(), options.adminId);
    }
  }
}

export async function unbanUser(userId: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { banned: false } });
  invalidateAccount(userId);
  await invalidateBannedAuthors();
  await clearPublicFeedCache(true);
}
