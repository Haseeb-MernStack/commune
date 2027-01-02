import { cache } from "./cache.js";

/**
 * The unread notification and message counts are asked for by every open tab on a timer, and
 * the answer rarely changes. With a shared cache (Redis) the answer is kept for a short time and
 * dropped the moment something changes it, so most of those requests cost no database work.
 *
 * Without a shared cache the counts are always read from the database: a per-instance copy could
 * not be dropped when another instance changes the data, and the badge would lag.
 *
 * Things that change a count without going through here (a block, a suspension, a deleted post
 * taking its notifications along) show up when the short lifetime ends.
 */
export const UNREAD_TTL_SECONDS = 30;

export type UnreadKind = "notifications" | "messages";

const keyOf = (kind: UnreadKind, userId: string) => `unread:${kind}:${userId}`;

/** The cached count for this person, or the result of `load`, which is then cached briefly. */
export async function cachedUnread(
  kind: UnreadKind,
  userId: string,
  load: () => Promise<number>,
): Promise<number> {
  if (!cache.shared) return load();
  const key = keyOf(kind, userId);
  const hit = await cache.get<number>(key);
  if (typeof hit === "number") return hit;
  const count = await load();
  await cache.set(key, count, UNREAD_TTL_SECONDS);
  return count;
}

/** Forgets the cached count, so the next request reads the new one. Never throws. */
export async function invalidateUnread(kind: UnreadKind, userId: string | { toString(): string }) {
  if (!cache.shared) return;
  await cache.del(keyOf(kind, String(userId)));
}
