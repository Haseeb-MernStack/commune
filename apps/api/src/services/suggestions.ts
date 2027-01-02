import type { Types } from "mongoose";
import type { SuggestedPersonDTO } from "@commune/shared";
import { Block } from "../models/Block.js";
import { Follow } from "../models/Follow.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { isPlusActive } from "../utils/plan.js";
import { cache, KEY_PREFIX } from "./cache.js";

/** How many people one answer holds. */
export const SUGGESTION_LIMIT = 5;
/** Only people who posted within this window count as "recently active". */
export const ACTIVE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
/** How many of the newest posts are read to find active authors (one indexed read, newest first). */
const RECENT_POSTS_SCANNED = 300;
/** How many of the viewer's follows are used to find mutual connections. */
const MY_FOLLOWS_USED = 500;
/** How long one answer is kept per person, in seconds. */
export const SUGGESTION_TTL_SECONDS = 60;

const key = (viewerId: string) => `${KEY_PREFIX}suggestions:${viewerId}`;

/** Forget the saved answer, so a follow or block is reflected on the next request. */
export function forgetSuggestions(viewerId: string): Promise<void> {
  return cache.del(key(viewerId));
}

/**
 * Up to five people the viewer does not follow, to show as "Who to follow". Candidates are the
 * authors of the newest posts (the `createdAt` index, one bounded read). Then everyone the viewer
 * already follows, has blocked or muted, who blocked the viewer, who is banned, or who is the viewer
 * is removed. People followed by the most of the viewer's own follows come first; ties go to the one
 * who posted most recently. Every lookup uses an index and reads a bounded number of rows.
 */
export async function computeSuggestions(
  viewerId: string,
  now = Date.now(),
): Promise<SuggestedPersonDTO[]> {
  const since = new Date(now - ACTIVE_WINDOW_MS);
  const recent = await Post.find({ createdAt: { $gte: since } })
    .sort({ createdAt: -1 })
    .limit(RECENT_POSTS_SCANNED)
    .select("author")
    .lean<{ author: Types.ObjectId }[]>();

  // Newest post first, so the order of first appearance is the order of recent activity.
  const seen = new Set<string>();
  const candidates: Types.ObjectId[] = [];
  for (const p of recent) {
    const id = String(p.author);
    if (id === viewerId || seen.has(id)) continue;
    seen.add(id);
    candidates.push(p.author);
  }
  if (candidates.length === 0) return [];

  const [followed, mine, blockedMe, myFollows] = await Promise.all([
    Follow.find({ follower: viewerId, following: { $in: candidates } })
      .select("following")
      .lean<{ following: Types.ObjectId }[]>(),
    Block.find({ blocker: viewerId, blocked: { $in: candidates } })
      .select("blocked")
      .lean<{ blocked: Types.ObjectId }[]>(),
    Block.find({ blocker: { $in: candidates }, blocked: viewerId, kind: "block" })
      .select("blocker")
      .lean<{ blocker: Types.ObjectId }[]>(),
    Follow.find({ follower: viewerId })
      .sort({ _id: -1 })
      .limit(MY_FOLLOWS_USED)
      .select("following")
      .lean<{ following: Types.ObjectId }[]>(),
  ]);

  const excluded = new Set<string>([
    ...followed.map((f) => String(f.following)),
    ...mine.map((b) => String(b.blocked)),
    ...blockedMe.map((b) => String(b.blocker)),
  ]);
  const eligible = candidates.filter((id) => !excluded.has(String(id)));
  if (eligible.length === 0) return [];

  // Mutual follows: how many of the people I follow also follow each candidate.
  const mutual = new Map<string, number>();
  if (myFollows.length > 0) {
    const links = await Follow.find({
      follower: { $in: myFollows.map((f) => f.following) },
      following: { $in: eligible },
    })
      .select("following")
      .lean<{ following: Types.ObjectId }[]>();
    for (const l of links)
      mutual.set(String(l.following), (mutual.get(String(l.following)) ?? 0) + 1);
  }

  const order = new Map(eligible.map((id, i) => [String(id), i]));
  const ranked = [...eligible].sort(
    (a, b) =>
      (mutual.get(String(b)) ?? 0) - (mutual.get(String(a)) ?? 0) ||
      order.get(String(a))! - order.get(String(b))!,
  );

  // Look up a few more than needed, so banned accounts can be skipped without a second round trip.
  const pool = ranked.slice(0, SUGGESTION_LIMIT * 3);
  const users = await User.find({ _id: { $in: pool }, banned: { $ne: true } })
    .select("username bio avatarUrl plusUntil")
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const followingMe = await Follow.find({ follower: { $in: pool }, following: viewerId })
    .select("follower")
    .lean<{ follower: Types.ObjectId }[]>();
  const followsYou = new Set(followingMe.map((f) => String(f.follower)));

  const items: SuggestedPersonDTO[] = [];
  for (const id of pool) {
    const u = byId.get(String(id));
    if (!u) continue;
    items.push({
      id: String(u._id),
      username: u.username,
      bio: u.bio ?? "",
      avatarUrl: u.avatarUrl ?? null,
      plus: isPlusActive(u.plusUntil),
      followedByMe: false,
      followsYou: followsYou.has(String(u._id)),
      mutualCount: mutual.get(String(u._id)) ?? 0,
    });
    if (items.length === SUGGESTION_LIMIT) break;
  }
  return items;
}

/** The saved answer for this viewer, or a fresh one (kept for a minute). */
export function suggestionsFor(viewerId: string): Promise<SuggestedPersonDTO[]> {
  return cache.remember(key(viewerId), SUGGESTION_TTL_SECONDS, () => computeSuggestions(viewerId));
}
