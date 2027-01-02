import { bumpCount } from "../services/profileCounts.js";
import mongoose from "mongoose";
import type { Request, Response } from "express";
import { FREE_POST_LENGTH } from "@commune/shared";
import type { CommentDTO, Page, PostDTO } from "@commune/shared";
import { Comment } from "../models/Comment.js";
import { Follow } from "../models/Follow.js";
import { Community } from "../models/Community.js";
import { Bookmark } from "../models/Bookmark.js";
import { Like } from "../models/Like.js";
import { Membership } from "../models/Membership.js";
import { Post } from "../models/Post.js";
import { notify } from "../services/notificationService.js";
import { unlockedPostIds } from "../services/purchaseService.js";
import { removePost } from "../services/moderationService.js";
import { lightWrite } from "../config/lightWrite.js";
import { runOutsideBudget } from "../config/requestBudget.js";
import { PostView } from "../models/PostView.js";
import { cache } from "../services/cache.js";
import { User } from "../models/User.js";
import { runInBackground } from "../utils/background.js";
import { isPlusActive } from "../utils/plan.js";
import { badRequest, forbidden, notFound } from "../utils/errors.js";
import {
  toCommentDTO,
  toPostDTO,
  type PopulatedAuthor,
  type PopulatedComment,
  type PopulatedPost,
} from "../utils/serializers.js";
import { assertNotBlockedBy, excludedAuthorIds } from "../services/blockService.js";

const AUTHOR_FIELDS = "username avatarUrl plusUntil";
const COMMUNITY_FIELDS = "slug name";

const param = (req: Request, name: string): string => {
  const value = req.params[name];
  if (!value || !mongoose.isValidObjectId(value)) throw badRequest("Invalid id");
  return value;
};

async function likedSet(userId: string, postIds: mongoose.Types.ObjectId[]) {
  const likes = await Like.find({ user: userId, post: { $in: postIds } })
    .select("post")
    .lean();
  return new Set(likes.map((l) => l.post.toString()));
}

async function bookmarkedSet(userId: string, postIds: mongoose.Types.ObjectId[]) {
  const rows = await Bookmark.find({ user: userId, post: { $in: postIds } })
    .select("post")
    .lean();
  return new Set(rows.map((b) => b.post.toString()));
}

async function loadPost(id: string): Promise<PopulatedPost> {
  const post = (await Post.findById(id)
    .populate("author", AUTHOR_FIELDS)
    .populate("community", COMMUNITY_FIELDS)
    .lean()) as unknown as PopulatedPost | null;
  if (!post) throw notFound("Post not found");
  return post;
}

/** Builds the DTO for a single post as seen by this viewer (paid content only if unlocked). */
async function withViewer(userId: string, post: PopulatedPost, liked: Set<string>) {
  const [unlocked, saved] = await Promise.all([
    unlockedPostIds(userId, [post]),
    bookmarkedSet(userId, [post._id]),
  ]);
  const key = post._id.toString();
  return toPostDTO(
    post,
    liked.has(key),
    unlocked.has(key) || post.priceCents == null,
    saved.has(key),
  );
}

/**
 * List queries leave out the paid text: up to 5,000 characters per post that a locked post would
 * load only to throw away. It is fetched afterwards for the few posts the viewer may read.
 */
export const WITHOUT_PREMIUM = "-premiumContent";

/** Fills in `premiumContent` for the paid posts in `unlocked` (the viewer's own or bought ones). */
async function attachPremiumContent(posts: PopulatedPost[], unlocked: Set<string>): Promise<void> {
  const readable = posts.filter((p) => p.priceCents != null && unlocked.has(p._id.toString()));
  if (readable.length === 0) return;
  const rows = await Post.find({ _id: { $in: readable.map((p) => p._id) } })
    .select("premiumContent")
    .lean();
  const textById = new Map(rows.map((r) => [r._id.toString(), r.premiumContent ?? null]));
  for (const p of readable) p.premiumContent = textById.get(p._id.toString()) ?? null;
}

/** Turns loaded posts into DTOs for one viewer (likes and paid-content access included). */
export async function presentPosts(userId: string, posts: PopulatedPost[]): Promise<PostDTO[]> {
  const ids = posts.map((p) => p._id);
  const [liked, unlocked, saved] = await Promise.all([
    likedSet(userId, ids),
    unlockedPostIds(userId, posts),
    bookmarkedSet(userId, ids),
  ]);
  await attachPremiumContent(posts, unlocked);
  return posts.map((p) => {
    const key = p._id.toString();
    return toPostDTO(p, liked.has(key), unlocked.has(key) || p.priceCents == null, saved.has(key));
  });
}

/**
 * Sends one cursor-paginated page of posts matching `baseFilter`. On a profile, `pin` is the pinned
 * post and its author, who the caller has already loaded.
 * Expects validated pagination params in res.locals.query (see the validate middleware).
 */
export async function sendPostPage(
  req: Request,
  res: Response,
  baseFilter: Record<string, unknown>,
  pin: { postId: mongoose.Types.ObjectId; author: PopulatedAuthor } | null = null,
) {
  const { cursor, after, limit } = (
    res.locals as { query: { cursor?: string; after?: string; limit: number } }
  ).query;
  if (cursor && !mongoose.isValidObjectId(cursor)) throw badRequest("Invalid cursor");
  if (after && !mongoose.isValidObjectId(after)) throw badRequest("Invalid cursor");
  if (cursor && after) throw badRequest("Send either cursor or after, not both");

  // A pinned post is shown once, first, on the first page only, so the rest of the list leaves it out.
  const idFilter = {
    ...(cursor ? { $lt: cursor } : {}),
    ...(after ? { $gt: after } : {}),
    ...(pin ? { $ne: pin.postId } : {}),
  };
  const filter = Object.keys(idFilter).length > 0 ? { ...baseFilter, _id: idFilter } : baseFilter;
  const loadPinned = async (): Promise<PopulatedPost | null> => {
    if (!pin) return null;
    const post = (await Post.findOne({ ...baseFilter, _id: pin.postId })
      .select(WITHOUT_PREMIUM)
      .populate("community", COMMUNITY_FIELDS)
      .lean()) as unknown as PopulatedPost | null;
    return post && { ...post, author: pin.author };
  };
  // `after` reads the nearest newer posts (oldest first), then puts them back in newest-first order.
  const loadPage = () =>
    Post.find(filter)
      .select(WITHOUT_PREMIUM)
      .sort({ _id: after ? 1 : -1 })
      .limit(limit + 1)
      .populate("author", AUTHOR_FIELDS)
      .populate("community", COMMUNITY_FIELDS)
      .lean() as unknown as Promise<PopulatedPost[]>;
  // The first page always shows the pinned post, so both are read at the same time.
  const [found, pinnedOnFirstPage] = await Promise.all([
    loadPage(),
    cursor || after ? null : loadPinned(),
  ]);
  const rows = after ? [...found].reverse() : found;
  // With `after`, the extra row is the newest one: it means there is still more above this page.
  const hasMore = found.length > limit;
  const posts = hasMore ? (after ? rows.slice(1) : rows.slice(0, limit)) : rows;
  // The top of the list is the page with neither cursor, or an `after` page with nothing newer.
  const atTop = after ? !hasMore : !cursor;
  // Whether an `after` page reaches the top is only known once it is read.
  const pinned = after && atTop ? await loadPinned() : pinnedOnFirstPage;
  const shown = pinned ? [pinned, ...posts] : posts;
  const ids = shown.map((p) => p._id);
  const [liked, saved, unlocked] = await Promise.all([
    likedSet(req.userId!, ids),
    bookmarkedSet(req.userId!, ids),
    unlockedPostIds(req.userId!, shown),
  ]);
  await attachPremiumContent(shown, unlocked);
  const body: Page<PostDTO> = {
    items: shown.map((p) => {
      const key = p._id.toString();
      return toPostDTO(
        p,
        liked.has(key),
        unlocked.has(key) || p.priceCents == null,
        saved.has(key),
        p === pinned,
      );
    }),
    // Going older: another page exists when the extra row came back. Going newer (after), the
    // posts below this page are always still there, so there is an older page to continue with.
    nextCursor: (after ? posts.length > 0 : hasMore)
      ? (posts[posts.length - 1]?._id.toString() ?? null)
      : null,
    // A page that does not start at the top says where to ask for the page above it.
    previousCursor: atTop ? null : (posts[0]?._id.toString() ?? null),
  };
  res.json(body);
}

export async function listPosts(req: Request, res: Response) {
  const { feed } = (res.locals as { query: { feed: "all" | "following" } }).query;
  const hidden = await excludedAuthorIds(req.userId!, req);

  const baseFilter: Record<string, unknown> = {};
  if (feed === "following") {
    const follows = await Follow.find({ follower: req.userId }).select("following").lean();
    const skip = new Set(hidden.map(String));
    baseFilter.author = {
      $in: [...follows.map((f) => f.following), req.userId].filter((id) => !skip.has(String(id))),
    };
  } else if (hidden.length > 0) {
    baseFilter.author = { $nin: hidden };
  }
  await sendPostPage(req, res, baseFilter);
}

export async function getPost(req: Request, res: Response) {
  const id = param(req, "id");
  // The post and the viewer's like are independent lookups: ask for both at once.
  const [post, liked] = await Promise.all([
    loadPost(id),
    likedSet(req.userId!, [new mongoose.Types.ObjectId(id)]),
  ]);
  res.json(await withViewer(req.userId!, post, liked));
}

export async function createPost(req: Request, res: Response) {
  // Long posts are a Commune Plus feature.
  if ((req.body.content as string).length > FREE_POST_LENGTH) {
    const author = await User.findById(req.userId).select("plusUntil").lean();
    if (!isPlusActive(author?.plusUntil)) {
      throw forbidden(`Posts over ${FREE_POST_LENGTH} characters need Commune Plus`);
    }
  }
  let communityId: string | null = null;
  if (req.body.community) {
    const community = await Community.findOne({ slug: req.body.community }).select("_id").lean();
    if (!community) throw notFound("Community not found");
    // Only members can post in a community.
    if (!(await Membership.exists({ user: req.userId, community: community._id }))) {
      throw forbidden("Join this community to post in it");
    }
    communityId = community._id.toString();
  }
  const created = await Post.create({
    author: req.userId,
    community: communityId,
    content: req.body.content,
    imageUrl: req.body.imageUrl ?? null,
    // A size is kept only with an image, and only as a pair.
    ...(req.body.imageUrl && req.body.imageWidth && req.body.imageHeight
      ? { imageWidth: req.body.imageWidth, imageHeight: req.body.imageHeight }
      : {}),
    ...(req.body.imageUrl && req.body.imageColor ? { imageColor: req.body.imageColor } : {}),
    // A description only makes sense with an image.
    ...(req.body.imageUrl && req.body.imageAlt ? { imageAlt: req.body.imageAlt } : {}),
    priceCents: req.body.priceCents ?? null,
    premiumContent: req.body.priceCents != null ? req.body.premiumContent : null,
  });
  await bumpCount(req.userId!, "postCount", 1);
  const post = await loadPost(created._id.toString());
  // The author can always read their own paid content.
  res.status(201).json(toPostDTO(post, false, true));
}

/** The author changes the text of their own post. The image, price and paid content are fixed. */
export async function updatePost(req: Request, res: Response) {
  const id = param(req, "id");
  const { content, imageAlt } = req.body as { content: string; imageAlt?: string | null };
  const post = await Post.findById(id).select("author content imageUrl imageAlt").lean();
  if (!post) throw notFound("Post not found");
  if (post.author.toString() !== req.userId) throw forbidden("You can only edit your own posts");
  if (!content && !post.imageUrl) throw badRequest("Write something or keep the image");

  // Long posts are a Commune Plus feature, the same rule as when creating one.
  if (content.length > FREE_POST_LENGTH && content !== post.content) {
    const author = await User.findById(req.userId).select("plusUntil").lean();
    if (!isPlusActive(author?.plusUntil)) {
      throw forbidden(`Posts over ${FREE_POST_LENGTH} characters need Commune Plus`);
    }
  }

  // Saving the same text is not an edit, so it never shows an "edited" label. Describing the
  // image better is not an edit of what was said either, so it does not set one.
  const changes: Record<string, unknown> = {};
  if (content !== post.content) Object.assign(changes, { content, editedAt: new Date() });
  if (imageAlt !== undefined && post.imageUrl && imageAlt !== (post.imageAlt ?? null)) {
    changes.imageAlt = imageAlt;
  }
  if (Object.keys(changes).length > 0) await Post.updateOne({ _id: id }, { $set: changes });
  const oid = new mongoose.Types.ObjectId(id);
  const [updated, liked, saved] = await Promise.all([
    loadPost(id),
    likedSet(req.userId!, [oid]),
    bookmarkedSet(req.userId!, [oid]),
  ]);
  // The author can always read their own paid content.
  res.json(toPostDTO(updated, liked.has(id), true, saved.has(id)));
}

export async function deletePost(req: Request, res: Response) {
  const id = param(req, "id");
  const post = await Post.findById(id).select("author community").lean();
  if (!post) throw notFound("Post not found");
  // Authors can delete their own posts; admins can remove anyone's; so can the owner of the
  // community the post was made in.
  const allowed =
    post.author.toString() === req.userId ||
    req.userRole === "admin" ||
    (post.community != null &&
      Boolean(
        await Membership.exists({ user: req.userId, community: post.community, role: "owner" }),
      ));
  if (!allowed) throw forbidden("You can only delete your own posts");

  await removePost(id, req.userId);
  res.status(204).end();
}

/**
 * Pins one of the signed-in person's own posts to the top of their profile, replacing the one
 * pinned before. Only the author can pin, and pinning an already pinned post changes nothing.
 */
export async function pinPost(req: Request, res: Response) {
  const id = param(req, "id");
  const post = await Post.findById(id).select("author").lean();
  if (!post) throw notFound("Post not found");
  if (post.author.toString() !== req.userId) throw forbidden("You can only pin your own posts");
  await User.updateOne({ _id: req.userId }, { $set: { pinnedPost: post._id } });
  res.json({ pinned: true });
}

/** Removes the pin, but only if it is this post, so a stale tab cannot unpin a different one. */
export async function unpinPost(req: Request, res: Response) {
  const id = param(req, "id");
  if (!mongoose.isValidObjectId(id)) throw notFound("Post not found");
  await User.updateOne({ _id: req.userId, pinnedPost: id }, { $set: { pinnedPost: null } });
  res.json({ pinned: false });
}

/** Changes a post's like count and returns the post with the new count, in one call. */
async function changeLikeCount(id: string, delta: 1 | -1): Promise<PopulatedPost> {
  const post = (await Post.findOneAndUpdate(
    { _id: id },
    { $inc: { likeCount: delta } },
    { returnDocument: "after" },
  )
    .populate("author", AUTHOR_FIELDS)
    .populate("community", COMMUNITY_FIELDS)
    .lean()) as unknown as PopulatedPost | null;
  if (!post) throw notFound("Post not found");
  return post;
}

/** Saves a new like and returns the post as it is afterwards. */
async function addLike(id: string, userId: string, username: string): Promise<PopulatedPost> {
  const target = await Post.findById(id).select("author").lean();
  if (!target) throw notFound("Post not found");
  const { muted } = await assertNotBlockedBy(userId, target.author);
  try {
    await Like.create({ post: id, user: userId });
  } catch (err) {
    // A concurrent request already created the like and counts it; treat as success.
    if ((err as { code?: number }).code === 11000) return loadPost(id);
    throw err;
  }
  const post = await changeLikeCount(id, 1);
  // The answer does not depend on it. Outside the request's budget, so that it is still created
  // when the person leaves right after the click.
  runInBackground(
    () =>
      runOutsideBudget(() =>
        notify({
          user: target.author,
          actor: userId,
          actorName: username,
          muted,
          type: "like",
          post: id,
        }),
      ),
    "like notification",
  );
  return post;
}

/**
 * Toggles the current user's like. The unique index makes this safe under concurrent clicks.
 * Only a new like is refused when the author has blocked the viewer: taking one back never is.
 */
export async function toggleLike(req: Request, res: Response) {
  const id = param(req, "id");
  const removed = await Like.findOneAndDelete({ post: id, user: req.userId });
  const post = removed
    ? await changeLikeCount(id, -1)
    : await addLike(id, req.userId!, req.account!.username);
  const liked = new Set(removed ? [] : [post._id.toString()]);
  res.json(await withViewer(req.userId!, post, liked));
}

/**
 * Saves or un-saves a post for the signed-in person. Saves are private to them.
 * A block stops a new save, never the removal of an old one.
 */
export async function toggleBookmark(req: Request, res: Response) {
  const id = param(req, "id");
  const target = await Post.findById(id).select("author").lean();
  if (!target) throw notFound("Post not found");

  const removed = await Bookmark.findOneAndDelete({ post: id, user: req.userId });
  if (!removed) {
    await assertNotBlockedBy(req.userId!, target.author);
    try {
      await Bookmark.create({ post: id, user: req.userId });
    } catch (err) {
      // A concurrent request already saved it; treat as success.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }

  const post = await loadPost(id);
  const liked = await likedSet(req.userId!, [post._id]);
  res.json(await withViewer(req.userId!, post, liked));
}

/** The signed-in person's saved posts, newest save first. Posts that are gone or hidden are skipped. */
export async function listSaved(req: Request, res: Response) {
  const { cursor, limit } = (res.locals as { query: { cursor?: string; limit: number } }).query;
  if (cursor && !mongoose.isValidObjectId(cursor)) throw badRequest("Invalid cursor");
  const hidden = await excludedAuthorIds(req.userId!, req);

  let rows: Array<{ _id: mongoose.Types.ObjectId; post: mongoose.Types.ObjectId }>;
  if (hidden.length > 0) {
    rows = (await Bookmark.aggregate([
      {
        $match: {
          user: new mongoose.Types.ObjectId(req.userId!),
          ...(cursor ? { _id: { $lt: new mongoose.Types.ObjectId(cursor) } } : {}),
        },
      },
      { $sort: { _id: -1 } },
      {
        $lookup: {
          from: Post.collection.name,
          localField: "post",
          foreignField: "_id",
          as: "postDoc",
        },
      },
      { $unwind: "$postDoc" },
      { $match: { "postDoc.author": { $nin: hidden } } },
      { $limit: limit + 1 },
      { $project: { _id: 1, post: 1 } },
    ])) as Array<{ _id: mongoose.Types.ObjectId; post: mongoose.Types.ObjectId }>;
  } else {
    rows = (await Bookmark.find({
      user: req.userId,
      ...(cursor ? { _id: { $lt: cursor } } : {}),
    })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean()) as Array<{ _id: mongoose.Types.ObjectId; post: mongoose.Types.ObjectId }>;
  }

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const hiddenSet = new Set(hidden.map(String));

  const found = (await Post.find({ _id: { $in: page.map((b) => b.post) } })
    .select(WITHOUT_PREMIUM)
    .populate("author", AUTHOR_FIELDS)
    .populate("community", COMMUNITY_FIELDS)
    .lean()) as unknown as PopulatedPost[];
  const byId = new Map(found.map((p) => [p._id.toString(), p]));
  const posts = page
    .map((b) => byId.get(b.post.toString()))
    .filter((p): p is PopulatedPost => !!p && !hiddenSet.has(String(p.author._id)));

  const body: Page<PostDTO> = {
    items: await presentPosts(req.userId!, posts),
    nextCursor: hasMore ? (page[page.length - 1]?._id.toString() ?? null) : null,
  };
  res.json(body);
}

/**
 * One cursor-paginated page of a post's comments, oldest first, walking the
 * { post: 1, _id: 1 } index. The cursor is the last id of the previous page.
 */
export async function listComments(req: Request, res: Response) {
  const id = param(req, "id");
  const { cursor, limit } = (res.locals as { query: { cursor?: string; limit: number } }).query;
  if (cursor && !mongoose.isValidObjectId(cursor)) throw badRequest("Invalid cursor");
  const hidden = await excludedAuthorIds(req.userId!, req);

  const rows = (await Comment.find({
    post: id,
    ...(cursor ? { _id: { $gt: cursor } } : {}),
    ...(hidden.length > 0 ? { author: { $nin: hidden } } : {}),
  })
    .sort({ _id: 1 })
    .limit(limit + 1)
    .populate("author", AUTHOR_FIELDS)
    .lean()) as unknown as PopulatedComment[];

  const hasMore = rows.length > limit;
  const comments = hasMore ? rows.slice(0, limit) : rows;
  const body: Page<CommentDTO> = {
    items: comments.map(toCommentDTO),
    nextCursor: hasMore ? (comments[comments.length - 1]?._id.toString() ?? null) : null,
  };
  res.json(body);
}

export async function addComment(req: Request, res: Response) {
  const id = param(req, "id");
  const target = await Post.findById(id).select("author").lean();
  if (!target) throw notFound("Post not found");
  const { muted } = await assertNotBlockedBy(req.userId!, target.author);

  const created = await Comment.create({ post: id, author: req.userId, content: req.body.content });
  await Post.updateOne({ _id: id }, { $inc: { commentCount: 1 } });
  await notify({
    user: target.author,
    actor: req.userId!,
    actorName: req.account!.username,
    muted,
    type: "comment",
    post: id,
  });

  const comment = (await Comment.findById(created._id)
    .populate("author", AUTHOR_FIELDS)
    .lean()) as unknown as PopulatedComment;
  res.status(201).json(toCommentDTO(comment));
}

/** How long a "this viewer already counted today" note is kept: a UTC day plus some slack. */
const VIEW_NOTE_SECONDS = 26 * 60 * 60;

/**
 * Counts a view of a post: once per viewer per day, never the author's own. Called by the web
 * app when a post page is opened; powers the Insights dashboard.
 *
 * Opening the same post again the same day is the common case, so a short note in the shared
 * cache (see services/cache.ts) answers it without touching the database. The database stays the
 * source of truth: its unique index still decides what counts, so a lost or missing note can only
 * cost one extra check, never a wrong count.
 */
export async function trackView(req: Request, res: Response) {
  const id = param(req, "id");
  if (!mongoose.isValidObjectId(id)) throw notFound("Post not found");
  const day = new Date().toISOString().slice(0, 10);
  const note = `view:${id}:${req.userId}:${day}`;
  if ((await cache.get(note)) !== null) {
    res.status(204).end();
    return;
  }
  const post = await Post.findById(id).select("author").lean();
  if (!post) throw notFound("Post not found");
  if (post.author.toString() !== req.userId) {
    const result = await PostView.updateOne(
      { post: id, viewer: req.userId, day },
      { $setOnInsert: { author: post.author, createdAt: new Date() } },
      // A lost view record only means one view is counted again: lighter write (docs/DATABASE.md).
      { upsert: true, ...lightWrite() },
    );
    if (result.upsertedCount > 0) await Post.updateOne({ _id: id }, { $inc: { viewCount: 1 } });
  }
  await cache.set(note, 1, VIEW_NOTE_SECONDS);
  res.status(204).end();
}

/**
 * The comment's author, the post's author and admins can delete a comment. The
 * post's comment count drops by one in the same step and never goes below zero.
 */
export async function deleteComment(req: Request, res: Response) {
  const id = param(req, "id");
  const comment = await Comment.findById(id).select("post author").lean();
  if (!comment) throw notFound("Comment not found");
  const post = await Post.findById(comment.post).select("author").lean();
  const allowed =
    comment.author.toString() === req.userId ||
    post?.author.toString() === req.userId ||
    req.userRole === "admin";
  if (!allowed) throw forbidden("You can only delete your own comments");
  // Two deletes of one comment (its author and the post's author at once, or a repeated request)
  // both pass the checks above; only the one that actually removed it lowers the count.
  const { deletedCount } = await Comment.deleteOne({ _id: comment._id });
  if (deletedCount === 1 && post) {
    // The count never goes below zero, even if it drifted.
    await Post.updateOne(
      { _id: post._id, commentCount: { $gt: 0 } },
      { $inc: { commentCount: -1 } },
    );
  }
  res.status(204).end();
}

//Allows user to Edit their own comment
export async function updateComment(req: Request, res: Response) {
  const id = param(req, "id");
  const { content } = req.body as { content: string };

  // Find the comment
  const comment = await Comment.findById(id).select("author content").lean();

  if (!comment) throw notFound("Comment not found");

  // Only the original comment author can edit it
  if (comment.author.toString() !== req.userId) {
    throw forbidden("You can only edit your own comments");
  }

  // Update only if the content has actually changed
  if (content !== comment.content) {
    await Comment.updateOne(
      { _id: id },
      {
        $set: {
          content,
          editedAt: new Date(),
        },
      },
    );
  }

  // Fetch the updated comment with author details
  const updatedComment = (await Comment.findById(id)
    .populate("author", AUTHOR_FIELDS)
    .lean()) as unknown as PopulatedComment;

  res.json(toCommentDTO(updatedComment));
}
