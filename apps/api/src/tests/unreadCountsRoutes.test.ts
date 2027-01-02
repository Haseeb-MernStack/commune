import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock("../services/cache.js", () => ({
  cache: {
    shared: true,
    get: async (k: string) => shared.store.get(k) ?? null,
    set: async (k: string, v: unknown) => {
      shared.store.set(k, v);
    },
    del: async (k: string) => {
      shared.store.delete(k);
    },
  },
}));

import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Notification } from "../models/Notification.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const auth = { Authorization: `Bearer ${signAccessToken(ME)}` };

beforeEach(() => {
  shared.store.clear();
  mockUser({ role: "user", banned: false });
  vi.spyOn(Block, "find").mockReturnValue({
    select: () => ({ lean: async () => [] }),
  } as never);
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/notifications/unread-count with a shared cache", () => {
  it("counts once, then answers from the cache, and again after the person reads everything", async () => {
    const count = vi.spyOn(Notification, "countDocuments").mockResolvedValue(4 as never);
    vi.spyOn(Notification, "updateMany").mockResolvedValue({} as never);

    expect((await request(app).get("/api/notifications/unread-count").set(auth)).body).toEqual({
      count: 4,
    });
    expect((await request(app).get("/api/notifications/unread-count").set(auth)).body).toEqual({
      count: 4,
    });
    expect(count).toHaveBeenCalledTimes(1);

    expect((await request(app).post("/api/notifications/read").set(auth)).status).toBe(204);
    count.mockResolvedValue(0 as never);
    expect((await request(app).get("/api/notifications/unread-count").set(auth)).body).toEqual({
      count: 0,
    });
    expect(count).toHaveBeenCalledTimes(2);
  });
});
