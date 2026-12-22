import mongoose from "mongoose";
import type { Request, Response } from "express";
import type { Page, PostDTO } from "@commune/shared";
import { Post } from "../models/Post.js";
import { cache, singleFlight } from "../services/cache.js";
import { badRequest } from "../utils/errors.js";
import { setPublicCache } from "../utils/publicCache.js";
import { toPostDTO, type PopulatedPost } from "../utils/serializers.js";
import { TRENDING_MAX_CANDIDATES, TRENDING_WINDOW_MS, sortTrending } from "../utils/trending.js";

/** Seconds the shared cache keeps the public Explore feeds between database reads. */
const PUBLIC_FEED_CACHE_TTL_SECONDS = 60;
const TRENDING_CACHE_KEY = "public:posts:trending";
const cachedKeys = new Set<string>();

/** Drops cached Explore responses (used between tests so mocks are not reused). The keys are bounded: one per allowed limit, plus trending. */
export async function clearPublicFeedCache(): Promise<void> {
  const keys = [...cachedKeys];
  cachedKeys.clear();
  await Promise.all(keys.map((k) => cache.del(k)));
}

/**
 * Latest posts for logged-out visitors. Paid posts are excluded entirely (not even teasers),
 * and nothing viewer-specific (likes) is included, so the response is the same for everyone.
 */
export async function listPosts(_req: Request, res: Response) {
  const { cursor, limit } = (res.locals as { query: { cursor?: string; limit: number } }).query;
  if (cursor && !mongoose.isValidObjectId(cursor)) throw badRequest("Invalid cursor");

  const load = async (): Promise<Page<PostDTO>> => {
    const filter = cursor ? { priceCents: null, _id: { $lt: cursor } } : { priceCents: null };
    const rows = (await Post.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .populate("author", "username avatarUrl plusUntil")
      .populate("community", "slug name")
      .lean()) as unknown as PopulatedPost[];

    const hasMore = rows.length > limit;
    const posts = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: posts.map((p) => toPostDTO(p, false, true)),
      nextCursor: hasMore ? (posts[posts.length - 1]?._id.toString() ?? null) : null,
    };
  };

  // Only the first page is shared: nearly every visitor loads it and it has one key per allowed
  // limit. Deeper pages have an unbounded number of cursors, so they go to the database (the CDN
  // header below still covers repeats) instead of filling the cache.
  let body: Page<PostDTO>;
  if (cursor) {
    body = await singleFlight(`public:posts:latest:${cursor}:${limit}`, load);
  } else {
    const key = `public:posts:latest:head:${limit}`;
    cachedKeys.add(key);
    body = await cache.remember<Page<PostDTO>>(key, PUBLIC_FEED_CACHE_TTL_SECONDS, load);
  }
  // Everyone gets the same answer, so the CDN may serve it for a minute and refresh in the background.
  setPublicCache(res, "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
  res.json(body);
}

/**
 * Trending posts from the last 24 hours, highest score first. Paid posts are excluded
 * entirely, as are posts from suspended accounts. The response is the same for everyone,
 * so the CDN may serve it for a minute.
 */
export async function listTrendingPosts(_req: Request, res: Response) {
  const { limit } = (res.locals as { query: { limit: number } }).query;
  cachedKeys.add(TRENDING_CACHE_KEY);
  const ranked = await cache.remember<PostDTO[]>(
    TRENDING_CACHE_KEY,
    PUBLIC_FEED_CACHE_TTL_SECONDS,
    async () => {
      const now = new Date();
      const since = new Date(now.getTime() - TRENDING_WINDOW_MS);
      const rows = (await Post.find({ priceCents: null, createdAt: { $gte: since } })
        .sort({ createdAt: -1 })
        .limit(TRENDING_MAX_CANDIDATES)
        .populate("author", "username avatarUrl plusUntil banned")
        .populate("community", "slug name")
        .lean()) as unknown as (PopulatedPost & { author?: { banned?: boolean } })[];
      const visible = rows.filter((p) => !p.author?.banned);
      return sortTrending(visible, now).map((p) => toPostDTO(p, false, true));
    },
  );
  const body: Page<PostDTO> = {
    items: ranked.slice(0, limit),
    nextCursor: null,
  };
  // Everyone gets the same answer, so the CDN may serve it for a minute.
  setPublicCache(res, "public, max-age=60, s-maxage=60, stale-while-revalidate=300");
  res.json(body);
}
