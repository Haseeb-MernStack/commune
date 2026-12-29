/**
 * A very short, per-instance memory of the fields the authorization middleware needs, so that
 * repeated writes from the same person do not each cost a database round trip. The username is
 * kept with them for the text of push notifications.
 *
 * Trade-off (documented in docs/SECURITY.md): another server instance can keep an old copy for at most
 * ACCOUNT_CACHE_TTL_MS. A suspension, role change or subscription change made on one instance
 * therefore applies everywhere within that time. The instance that makes the change drops its own
 * copy immediately through invalidateAccount().
 */
export type AccountSnapshot = {
  /** Only deleting the account changes it. */
  username: string;
  role: "user" | "admin";
  banned: boolean;
  emailVerified: boolean;
  plusUntil: Date | null;
};

export const ACCOUNT_CACHE_TTL_MS = 10_000;
export const ACCOUNT_CACHE_MAX = 2_000;

type Entry = { account: AccountSnapshot; expires: number };
const entries = new Map<string, Entry>();

// Tests run without a database and change accounts directly, so the cache is off there unless a
// test turns it on with setAccountCacheTtl().
let ttlMs = process.env.NODE_ENV === "test" ? 0 : ACCOUNT_CACHE_TTL_MS;

export function setAccountCacheTtl(value: number): void {
  ttlMs = value;
  entries.clear();
}

export function getCachedAccount(userId: string, now = Date.now()): AccountSnapshot | null {
  const entry = entries.get(userId);
  if (!entry) return null;
  if (entry.expires <= now) {
    entries.delete(userId);
    return null;
  }
  return entry.account;
}

export function cacheAccount(userId: string, account: AccountSnapshot, now = Date.now()): void {
  if (ttlMs <= 0) return;
  if (!entries.has(userId) && entries.size >= ACCOUNT_CACHE_MAX) {
    // Drop expired copies first; if the map is still full, drop the oldest one.
    for (const [key, entry] of entries) if (entry.expires <= now) entries.delete(key);
    if (entries.size >= ACCOUNT_CACHE_MAX) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
  }
  entries.delete(userId); // re-insert so the Map stays ordered by age
  entries.set(userId, { account, expires: now + ttlMs });
}

/** Call after anything that changes username, banned, role, emailVerified or plusUntil. */
export function invalidateAccount(userId: unknown): void {
  entries.delete(String(userId));
}

export function accountCacheSize(): number {
  return entries.size;
}
