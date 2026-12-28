import type { Request } from "express";
import { Types } from "mongoose";
import { Block } from "../models/Block.js";
import { forbidden } from "../utils/errors.js";
import { bannedAuthorIds } from "./bannedAuthors.js";
import { createIdListCache } from "./idListCache.js";

/** The only thing a blocked person is ever told. It must not mention blocking. */
export const BLOCKED_MESSAGE = "This action isn't available";

/** Short shared TTL so busy signed-in feeds reuse block lists cleanly when Redis is enabled. */
export const BLOCK_CACHE_TTL_SECONDS = 30;

type Id = string | Types.ObjectId;

const hiddenKey = (viewerId: string) => `blocks:hidden:${viewerId}`;
const blockedKey = (viewerId: string) => `blocks:blocked:${viewerId}`;
const blockListCache = createIdListCache(BLOCK_CACHE_TTL_SECONDS);

/** Clears cached hidden/blocked author lists for `viewerId` so changes apply at once. */
export async function invalidateBlocks(viewerId: string, req?: Request): Promise<void> {
  await Promise.all([
    blockListCache.invalidate(hiddenKey(viewerId), req),
    blockListCache.invalidate(blockedKey(viewerId), req),
  ]);
}

/** People whose posts this viewer does not want to see: muted and blocked. */
export function hiddenAuthorIds(viewerId: string, req?: Request): Promise<Types.ObjectId[]> {
  return blockListCache.read(
    hiddenKey(viewerId),
    async () => {
      const rows = await Block.find({ blocker: viewerId }).select("blocked").lean();
      return rows.map((r) => r.blocked);
    },
    req,
  );
}

/** People this viewer has blocked (not just muted). */
export function blockedByMeIds(viewerId: string, req?: Request): Promise<Types.ObjectId[]> {
  return blockListCache.read(
    blockedKey(viewerId),
    async () => {
      const rows = await Block.find({ blocker: viewerId, kind: "block" }).select("blocked").lean();
      return rows.map((r) => r.blocked);
    },
    req,
  );
}

/** All authors excluded from post lists for `viewerId`: muted, blocked, and suspended accounts. */
export async function excludedAuthorIds(
  viewerId: string,
  req?: Request,
): Promise<Types.ObjectId[]> {
  const [hidden, banned] = await Promise.all([
    hiddenAuthorIds(viewerId, req),
    bannedAuthorIds(req),
  ]);
  if (banned.length === 0) return hidden;
  if (hidden.length === 0) return banned;
  const seen = new Set(hidden.map(String));
  const combined = [...hidden];
  for (const id of banned) {
    const s = String(id);
    if (!seen.has(s)) {
      seen.add(s);
      combined.push(id);
    }
  }
  return combined;
}

/**
 * Refuses with a neutral error when `targetId` has blocked `actorId`. Otherwise says whether they
 * muted them, which is the same row, so that `notify()` does not have to look it up again.
 */
export async function assertNotBlockedBy(actorId: Id, targetId: Id): Promise<{ muted: boolean }> {
  const row = await Block.findOne({ blocker: targetId, blocked: actorId }).select("kind").lean();
  if (row?.kind === "block") throw forbidden(BLOCKED_MESSAGE);
  return { muted: row !== null };
}

/** Messaging needs both directions: they blocked me (neutral error) or I blocked them (say how to fix it). */
export async function assertCanMessage(actorId: string, targetId: string): Promise<void> {
  const rows = await Block.find({
    kind: "block",
    $or: [
      { blocker: actorId, blocked: targetId },
      { blocker: targetId, blocked: actorId },
    ],
  })
    .select("blocker")
    .lean();
  if (rows.some((r) => String(r.blocker) === targetId)) throw forbidden(BLOCKED_MESSAGE);
  if (rows.length > 0) throw forbidden("Unblock this person to message them");
}
