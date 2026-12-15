import { beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({
  on: true,
  store: new Map<string, unknown>(),
}));

vi.mock("../services/cache.js", () => ({
  cache: {
    get shared() {
      return shared.on;
    },
    get: async (k: string) => shared.store.get(k) ?? null,
    set: async (k: string, v: unknown) => {
      shared.store.set(k, v);
    },
    del: async (k: string) => {
      shared.store.delete(k);
    },
  },
}));

import { UNREAD_TTL_SECONDS, cachedUnread, invalidateUnread } from "../services/unreadCounts.js";

beforeEach(() => {
  shared.on = true;
  shared.store.clear();
});

describe("cached unread counts", () => {
  it("reads the database once for repeated requests inside the lifetime", async () => {
    const load = vi.fn().mockResolvedValue(3);
    expect(await cachedUnread("notifications", "u1", load)).toBe(3);
    expect(await cachedUnread("notifications", "u1", load)).toBe(3);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps zero as a real answer", async () => {
    const load = vi.fn().mockResolvedValue(0);
    await cachedUnread("messages", "u1", load);
    expect(await cachedUnread("messages", "u1", load)).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps people and kinds apart", async () => {
    const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    expect(await cachedUnread("notifications", "u1", load)).toBe(1);
    expect(await cachedUnread("notifications", "u2", load)).toBe(2);
    expect(await cachedUnread("messages", "u1", load)).toBe(3);
  });

  it("reads the new number after invalidation", async () => {
    const load = vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    expect(await cachedUnread("notifications", "u1", load)).toBe(2);
    await invalidateUnread("notifications", "u1");
    expect(await cachedUnread("notifications", "u1", load)).toBe(0);
  });

  it("is kept for 30 seconds", () => {
    expect(UNREAD_TTL_SECONDS).toBe(30);
  });

  it("always reads the database when the cache is not shared", async () => {
    shared.on = false;
    const load = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(5);
    expect(await cachedUnread("messages", "u1", load)).toBe(4);
    expect(await cachedUnread("messages", "u1", load)).toBe(5);
    expect(shared.store.size).toBe(0);
  });
});
