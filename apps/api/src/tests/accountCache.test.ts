import type { Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireActive, requirePlus } from "../middleware/auth.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import {
  ACCOUNT_CACHE_MAX,
  accountCacheSize,
  cacheAccount,
  getCachedAccount,
  invalidateAccount,
  setAccountCacheTtl,
} from "../services/accountCache.js";
import { banUser, unbanUser } from "../services/moderationService.js";

const active = {
  username: "sam",
  role: "user",
  banned: false,
  emailVerified: true,
  plusUntil: null,
} as const;

function lookups(user: Record<string, unknown> | null) {
  return vi.spyOn(User, "findById").mockImplementation((() => ({
    select: () => ({ lean: () => Promise.resolve(user) }),
  })) as never);
}

async function run(mw: typeof requireActive, req: Partial<Request>) {
  const next = vi.fn();
  await mw(req as Request, {} as Response, next);
  return next.mock.calls[0]?.[0] as { statusCode?: number; status?: number } | undefined;
}

afterEach(() => {
  setAccountCacheTtl(0);
  vi.restoreAllMocks();
});

describe("account lookup", () => {
  it("looks the account up once per request when requireActive and requirePlus both run", async () => {
    const spy = lookups({ role: "user", banned: false, plusUntil: new Date(Date.now() + 60_000) });
    const req: Partial<Request> = { userId: "u1" };
    expect(await run(requireActive, req)).toBeUndefined();
    expect(await run(requirePlus, req)).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(req.account?.plusUntil).toBeInstanceOf(Date);
  });

  it("refuses Plus routes without an active plan", async () => {
    lookups({ role: "user", banned: false, plusUntil: null });
    const err = await run(requirePlus, { userId: "u2" });
    expect(err).toBeDefined();
  });

  it("serves a second request from memory within the TTL", async () => {
    setAccountCacheTtl(10_000);
    const spy = lookups({ role: "user", banned: false, emailVerified: true });
    await run(requireActive, { userId: "u3" });
    await run(requireActive, { userId: "u3" });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("looks again after the TTL has passed", () => {
    setAccountCacheTtl(10_000);
    const now = 1_000_000;
    cacheAccount("u4", { ...active }, now);
    expect(getCachedAccount("u4", now + 9_999)).not.toBeNull();
    expect(getCachedAccount("u4", now + 10_000)).toBeNull();
    expect(accountCacheSize()).toBe(0);
  });

  it("refuses a suspended account straight after an explicit ban on this instance", async () => {
    setAccountCacheTtl(10_000);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    lookups({ role: "user", banned: false, emailVerified: true });
    expect(await run(requireActive, { userId: "u5" })).toBeUndefined();
    expect(getCachedAccount("u5")).not.toBeNull();

    vi.spyOn(RefreshToken, "deleteMany").mockResolvedValue({} as never);
    await banUser("u5", { removePosts: false });
    expect(update).toHaveBeenCalled();
    expect(getCachedAccount("u5")).toBeNull();

    lookups({ role: "user", banned: true, emailVerified: true });
    const err = await run(requireActive, { userId: "u5" });
    expect(err?.statusCode ?? err?.status).toBe(403);
  });

  it("drops the cached copy when an account is unbanned or invalidated", async () => {
    setAccountCacheTtl(10_000);
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    cacheAccount("u6", { ...active, banned: true });
    await unbanUser("u6");
    expect(getCachedAccount("u6")).toBeNull();
    cacheAccount("u6", { ...active });
    invalidateAccount("u6");
    expect(getCachedAccount("u6")).toBeNull();
  });

  it("never holds more than the size cap", () => {
    setAccountCacheTtl(10_000);
    for (let i = 0; i < ACCOUNT_CACHE_MAX + 500; i++) cacheAccount(`user-${i}`, { ...active });
    expect(accountCacheSize()).toBe(ACCOUNT_CACHE_MAX);
    expect(getCachedAccount("user-0")).toBeNull(); // the oldest went first
    expect(getCachedAccount(`user-${ACCOUNT_CACHE_MAX + 499}`)).not.toBeNull();
  });
});
