import type { Request } from "express";
import { Types } from "mongoose";
import { clearRequestMemoKey, memoInRequest } from "../config/requestBudget.js";
import { cache } from "./cache.js";

const OBJECT_ID_HEX = /^[0-9a-fA-F]{24}$/;

export function toObjectIds(ids: string[]): Types.ObjectId[] {
  return ids.map((id) =>
    OBJECT_ID_HEX.test(id) ? new Types.ObjectId(id) : (id as unknown as Types.ObjectId),
  );
}

/**
 * Deduplicates an ObjectId list per request (via `req.blockCache` and the request budget
 * context) and shares it for `ttlSeconds` when a shared Redis cache is active. Never caches
 * across requests on instance-local memory alone so moderation changes apply immediately across
 * instances.
 */
export function createIdListCache(ttlSeconds: number) {
  let invalidationSeq = 0;

  return {
    read(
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
          await cache.set(key, ids.map(String), ttlSeconds);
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
    },

    async invalidate(key: string, req?: Request): Promise<void> {
      invalidationSeq += 1;
      req?.blockCache?.delete(key);
      clearRequestMemoKey(key);
      await cache.del(key);
    },
  };
}
