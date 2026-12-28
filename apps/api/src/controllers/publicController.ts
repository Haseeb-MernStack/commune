import mongoose from "mongoose";
import type { Request, Response } from "express";
import type { Page, PostDTO } from "@commune/shared";
import { Post } from "../models/Post.js";
import { bannedAuthorIds } from "../services/bannedAuthors.js";
import { cache, singleFlight } from "../services/cache.js";
import { badRequest } from "../utils/errors.js";
import { setPublicCache } from "../utils/publicCache.js";
import { toPostDTO, type PopulatedPost } from "../utils/serializers.js";
import { TRENDING_MAX_CANDIDATES, TRENDING_WINDOW_MS, sortTrending } from "../utils/trending.js";

/** Seconds the shared cache keeps the public Explore feeds between database reads. */
const PUBLIC_FEED_CACHE_TTL_SECONDS = 60;
const TRENDING_CACHE_KEY = "public:posts:trending";
const PUBLIC_FEED_GEN_KEY = "public:posts:gen";
const MAX_PUBLIC_LIMIT = 50;
const cachedKeys = new Set<string>();
let lastKnownFeedGen = 0;

async function feedCacheKey(base: string): Promise<string> {
  if (!cache.shared) return base;
  const gen = (await cache.get<number>(PUBLIC_FEED_GEN_KEY)) ?? 0;
  lastKnownFeedGen = gen;
  return `${base}:v${gen}`;
}

/** Drops cached Explore responses so moderation updates and test runs do not serve stale feeds. */
export async function clearPublicFeedCache(includeShared = false): Promise<void> {
  const keys = new Set<string>(cachedKeys);
  if (includeShared) {
    keys.add(TRENDING_CACHE_KEY);
    if (cache.shared) {
      const prevGen = lastKnownFeedGen;
      const bumped =
        typeof cache.incrShared === "function"
          ? await cache.incrShared(PUBLIC_FEED_GEN_KEY)
          : typeof cache.incr === "function"
            ? await cache.incr(PUBLIC_FEED_GEN_KEY)
            : null;
      if (bumped !== null) {
        lastKnownFeedGen = bumped;
      } else {
        // Shared generation bump failed; delete active versioned payload keys so stale feeds do not linger.
        const activeGen =
          typeof cache.get === "function"
            ? ((await cache.get<number>(PUBLIC_FEED_GEN_KEY)) ?? prevGen)
            : prevGen;
        for (const gen of new Set([activeGen, prevGen])) {
          keys.add(`${TRENDING_CACHE_KEY}:v${gen}`);
          for (let limit = 1; limit <= MAX_PUBLIC_LIMIT; limit += 1) {
            keys.add(`public:posts:latest:head:${limit}:v${gen}`);
          }
        }
      }
      for (let limit = 1; limit <= MAX_PUBLIC_LIMIT; limit += 1) {
        keys.add(`public:posts:latest:head:${limit}`);
      }
    }
  }
  cachedKeys.clear();
  if (keys.size === 0 || typeof cache.del !== "function") return;
  await Promise.all([...keys].map((k) => cache.del(k)));
}

/**
 * Latest posts for logged-out visitors. Paid posts and suspended authors are excluded entirely
 * in the query, and nothing viewer-specific (likes) is included, so the response is the same
 * for everyone.
 */
export async function listPosts(_req: Request, res: Response) {
  const { cursor, limit } = (res.locals as { query: { cursor?: string; limit: number } }).query;
  if (cursor && !mongoose.isValidObjectId(cursor)) throw badRequest("Invalid cursor");

  const load = async (): Promise<Page<PostDTO>> => {
    const banned = await bannedAuthorIds();
    const filter: Record<string, unknown> = {
      priceCents: null,
      ...(cursor ? { _id: { $lt: cursor } } : {}),
      ...(banned.length > 0 ? { author: { $nin: banned } } : {}),
    };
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
    const key = await feedCacheKey(`public:posts:latest:head:${limit}`);
    cachedKeys.add(key);
    body = await cache.remember<Page<PostDTO>>(key, PUBLIC_FEED_CACHE_TTL_SECONDS, load);
  }
  // Everyone gets the same answer, so the CDN may serve it for a minute and refresh in the background.
  setPublicCache(res, "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
  res.json(body);
}

/**
 * Trending posts from the last 24 hours, highest score first. Paid posts and suspended authors
 * are excluded directly in the query so banned authors never consume candidate slots.
 */
export async function listTrendingPosts(_req: Request, res: Response) {
  const { limit } = (res.locals as { query: { limit: number } }).query;
  const key = await feedCacheKey(TRENDING_CACHE_KEY);
  cachedKeys.add(key);
  const ranked = await cache.remember<PostDTO[]>(key, PUBLIC_FEED_CACHE_TTL_SECONDS, async () => {
    const now = new Date();
    const since = new Date(now.getTime() - TRENDING_WINDOW_MS);
    const banned = await bannedAuthorIds();
    const rows = (await Post.find({
      priceCents: null,
      createdAt: { $gte: since },
      ...(banned.length > 0 ? { author: { $nin: banned } } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(TRENDING_MAX_CANDIDATES)
      .populate("author", "username avatarUrl plusUntil")
      .populate("community", "slug name")
      .lean()) as unknown as PopulatedPost[];
    return sortTrending(rows, now).map((p) => toPostDTO(p, false, true));
  });
  const body: Page<PostDTO> = {
    items: ranked.slice(0, limit),
    nextCursor: null,
  };
  // Everyone gets the same answer, so the CDN may serve it for a minute.
  setPublicCache(res, "public, max-age=60, s-maxage=60, stale-while-revalidate=300");
  res.json(body);
}
