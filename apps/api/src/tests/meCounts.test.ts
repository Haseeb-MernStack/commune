import mongoose from "mongoose";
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
import { Conversation } from "../models/Conversation.js";
import { Notification } from "../models/Notification.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = oid().toString();
const OTHER = oid();
const auth = { Authorization: `Bearer ${signAccessToken(ME)}` };

beforeEach(() => {
  shared.store.clear();
  mockUser({ role: "user", banned: false });
});

afterEach(() => vi.restoreAllMocks());

describe("GET /api/me/counts", () => {
  it("returns both badge counts from the shared cache in one authenticated response", async () => {
    const notificationCount = vi
      .spyOn(Notification, "countDocuments")
      .mockResolvedValue(3 as never);
    vi.spyOn(Conversation, "find").mockImplementation((() => ({
      select: () => ({
        lean: async () => [{ _id: oid(), participants: [ME, OTHER] }],
      }),
    })) as never);
    vi.spyOn(User, "find").mockImplementation((() => ({
      select: () => ({
        lean: async () => [{ _id: OTHER, username: "sam", banned: false }],
      }),
    })) as never);
    vi.spyOn(Block, "find").mockReturnValue({
      select: () => ({ lean: async () => [] }),
    } as never);

    const res = await request(app).get("/api/me/counts").set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ notifications: 3, messages: 1 });
    expect(res.headers["cache-control"]).toBe("no-store");

    const again = await request(app).get("/api/me/counts").set(auth);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ notifications: 3, messages: 1 });
    expect(notificationCount).toHaveBeenCalledTimes(1);
  });

  it("requires a signed-in person", async () => {
    const res = await request(app).get("/api/me/counts");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });
});
