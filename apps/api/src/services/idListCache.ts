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
export function createIdListCache(ttlSeconds: number, options: { versioned?: boolean } = {}) {
  let invalidationSeq = 0;
  const lastGens = new Map<string, number>();
  const genKey = (key: string) => `${key}:gen`;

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
        const genBefore = options.versioned ? ((await cache.get<number>(genKey(key))) ?? 0) : 0;
        if (options.versioned) lastGens.set(key, genBefore);
        const cacheKey = options.versioned ? `${key}:v${genBefore}` : key;
        const cached = await cache.get<string[]>(cacheKey);
        if (cached !== null) return toObjectIds(cached);
        const ids = await query();
        const genAfter = options.versioned ? ((await cache.get<number>(genKey(key))) ?? 0) : 0;
        if (invalidationSeq === seqBefore && genAfter === genBefore) {
          await cache.set(cacheKey, ids.map(String), ttlSeconds);
          const genCommitted = options.versioned
            ? ((await cache.get<number>(genKey(key))) ?? 0)
            : 0;
          if (invalidationSeq !== seqBefore || genCommitted !== genBefore) {
            await cache.del(cacheKey);
          }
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
      if (options.versioned && cache.shared) {
        const prevKnown = lastGens.get(key) ?? 0;
        const bumped =
          typeof cache.incrShared === "function"
            ? await cache.incrShared(genKey(key))
            : await cache.incr(genKey(key));
        if (bumped !== null) {
          lastGens.set(key, bumped);
          if (bumped > 0) await cache.del(`${key}:v${bumped - 1}`);
        } else {
          // Shared increment failed: purge active versioned payloads directly instead of relying on local state.
          const activeGen = (await cache.get<number>(genKey(key))) ?? prevKnown;
          await cache.del(`${key}:v${activeGen}`);
          if (prevKnown !== activeGen) await cache.del(`${key}:v${prevKnown}`);
        }
      }
      await cache.del(key);
    },
  };
}
