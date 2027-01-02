import type { Request } from "express";
import { Types } from "mongoose";
import { User } from "../models/User.js";
import { createIdListCache } from "./idListCache.js";

/** Short shared TTL so busy feeds reuse the suspended-author list cleanly when Redis is enabled. */
export const BANNED_AUTHORS_CACHE_TTL_SECONDS = 30;
const BANNED_AUTHORS_KEY = "banned:authors";

const bannedListCache = createIdListCache(BANNED_AUTHORS_CACHE_TTL_SECONDS, { versioned: true });

/** Suspended accounts whose posts are excluded directly in post queries across all feeds. */
export function bannedAuthorIds(req?: Request): Promise<Types.ObjectId[]> {
  return bannedListCache.read(
    BANNED_AUTHORS_KEY,
    async () => {
      const rows = await User.find({ banned: true })
        .select("_id")
        .lean<{ _id: Types.ObjectId }[]>();
      return rows.map((r) => r._id);
    },
    req,
  );
}

/** Clears cached suspended-author IDs so a ban or unban takes effect immediately. */
export function invalidateBannedAuthors(req?: Request): Promise<void> {
  return bannedListCache.invalidate(BANNED_AUTHORS_KEY, req);
}
