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
import { bumpCount } from "./profileCounts.js";
import { invalidateAccount } from "./accountCache.js";
import { disconnectUser } from "./realtime.js";
import { deleteUploadIfUnused, deleteUploadsIfUnused } from "./uploadService.js";

/**
 * Deletes a post and everything attached to it (comments, likes, notifications, views, image).
 * Open reports about the post are marked resolved so they leave the admin queue.
 * Used both when authors delete their own posts and when admins remove posts.
 */
export async function removePost(postId: string, resolvedBy?: string): Promise<void> {
  const post = await Post.findById(postId).select("imageUrl author");
  if (!post) return;

  await Promise.all([
    post.deleteOne(),
    Comment.deleteMany({ post: postId }),
    Like.deleteMany({ post: postId }),
    Bookmark.deleteMany({ post: postId }),
    Notification.deleteMany({ post: postId }),
    // Insights' daily chart counts these rows, so a deleted post must take them along.
    PostView.deleteMany({ post: postId }),
    Report.updateMany(
      { post: postId, status: "open" },
      { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: resolvedBy ?? null } },
    ),
  ]);
  await bumpCount(post.author, "postCount", -1);
  await deleteUploadIfUnused(post.imageUrl);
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
