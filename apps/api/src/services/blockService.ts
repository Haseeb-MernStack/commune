import type { Request } from "express";
import { Types } from "mongoose";
import { clearRequestMemoKey, memoInRequest } from "../config/requestBudget.js";
import { Block } from "../models/Block.js";
import { forbidden } from "../utils/errors.js";
import { cache } from "./cache.js";

/** The only thing a blocked person is ever told. It must not mention blocking. */
export const BLOCKED_MESSAGE = "This action isn't available";

/** Short shared TTL so busy signed-in feeds reuse block lists cleanly when Redis is enabled. */
export const BLOCK_CACHE_TTL_SECONDS = 30;

type Id = string | Types.ObjectId;

const OBJECT_ID_HEX = /^[0-9a-fA-F]{24}$/;
const hiddenKey = (viewerId: string) => `blocks:hidden:${viewerId}`;
const blockedKey = (viewerId: string) => `blocks:blocked:${viewerId}`;

/** Bumped on every invalidation so a slower in-flight read never writes stale rows into cache. */
let invalidationSeq = 0;

function toObjectIds(ids: string[]): Types.ObjectId[] {
  return ids.map((id) =>
    OBJECT_ID_HEX.test(id) ? new Types.ObjectId(id) : (id as unknown as Types.ObjectId),
  );
}

/**
 * Deduplicates a block list lookup per request (via both `req` and the request budget
 * context) and shares it for 30s when a shared Redis cache is active. Never caches across
 * requests on instance-local memory alone so blocks take effect immediately across instances.
 */
function readCachedBlockList(
  key: string,
  query: () => Promise<Types.ObjectId[]>,
  req?: Request,
): Promise<Types.ObjectId[]> {
  const fromReq = req?.blockCache?.get(key);
  if (fromReq) return fromReq;

  const promise = memoInRequest(key, async () => {
    if (!cache.shared) return query();
    const seqBefore = invalidationSeq;
    const cached = await cache.get<string[]>(key);
    if (cached !== null) return toObjectIds(cached);
    const ids = await query();
    if (invalidationSeq === seqBefore) {
      await cache.set(key, ids.map(String), BLOCK_CACHE_TTL_SECONDS);
      if (invalidationSeq !== seqBefore) await cache.del(key);
    }
    return ids;
  }).catch((err) => {
    if (req?.blockCache?.get(key) === promise) req.blockCache.delete(key);
    throw err;
  });

  if (req) {
    req.blockCache ??= new Map();
    req.blockCache.set(key, promise);
  }
  return promise;
}

/** Clears cached hidden/blocked author lists for `viewerId` so changes apply at once. */
export async function invalidateBlocks(viewerId: string, req?: Request): Promise<void> {
  invalidationSeq += 1;
  const keys = [hiddenKey(viewerId), blockedKey(viewerId)];
  for (const key of keys) {
    req?.blockCache?.delete(key);
    clearRequestMemoKey(key);
  }
  await Promise.all(keys.map((key) => cache.del(key)));
}

/** People whose posts this viewer does not want to see: muted and blocked. */
export function hiddenAuthorIds(viewerId: string, req?: Request): Promise<Types.ObjectId[]> {
  return readCachedBlockList(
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
  return readCachedBlockList(
    blockedKey(viewerId),
    async () => {
      const rows = await Block.find({ blocker: viewerId, kind: "block" }).select("blocked").lean();
      return rows.map((r) => r.blocked);
    },
    req,
  );
}

/** Refuses with a neutral error when `targetId` has blocked `actorId`. */
export async function assertNotBlockedBy(actorId: Id, targetId: Id): Promise<void> {
  if (await Block.exists({ blocker: targetId, blocked: actorId, kind: "block" })) {
    throw forbidden(BLOCKED_MESSAGE);
  }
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
