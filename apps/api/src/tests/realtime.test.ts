import mongoose from "mongoose";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { Block } from "../models/Block.js";
import { Conversation } from "../models/Conversation.js";
import { Message } from "../models/Message.js";
import { Notification } from "../models/Notification.js";
import { User } from "../models/User.js";
import { notify } from "../services/notificationService.js";
import { disconnectUser, emitToUsers, resetRealtimeBreaker } from "../services/realtime.js";
import { signAccessToken } from "../utils/tokens.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = oid().toString();
const OTHER = oid();
const auth = { Authorization: `Bearer ${signAccessToken(ME)}` };
const SECRET = "r".repeat(40);
const leanOf = (value: unknown) => ({ lean: () => Promise.resolve(value) });

function enableRealtime() {
  (env as { REALTIME_URL?: string }).REALTIME_URL = "http://realtime.test";
  (env as { REALTIME_SECRET?: string }).REALTIME_SECRET = SECRET;
}

beforeEach(() => {
  resetRealtimeBreaker();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  (env as { REALTIME_URL?: string }).REALTIME_URL = undefined;
  (env as { REALTIME_SECRET?: string }).REALTIME_SECRET = undefined;
});

describe("realtime bridge", () => {
  it("does nothing when the realtime service is not configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await emitToUsers([ME], "message:new", {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts to the service with the shared secret and removes duplicate recipients", async () => {
    enableRealtime();
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await emitToUsers([ME, ME, OTHER], "message:new", { hello: 1 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://realtime.test/internal/emit");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(init.body as string)).toEqual({
      to: [ME, OTHER.toString()],
      event: "message:new",
      payload: { hello: 1 },
    });
  });

  it("never throws, and stops calling a service that is down for a while", async () => {
    enableRealtime();
    const fetchMock = vi.fn(async () => {
      throw new Error("down");
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(emitToUsers([ME], "message:new")).resolves.toBeUndefined();
    await emitToUsers([ME], "message:new");
    await disconnectUser(ME);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/internal/conversations/:id/participants", () => {
  const id = oid().toString();

  it("is invisible without the secret", async () => {
    enableRealtime();
    expect((await request(app).get(`/api/internal/conversations/${id}/participants`)).status).toBe(
      404,
    );
    const wrong = await request(app)
      .get(`/api/internal/conversations/${id}/participants`)
      .set("Authorization", "Bearer nope");
    expect(wrong.status).toBe(404);
  });

  it("is invisible when realtime is not configured, even with a user token", async () => {
    const res = await request(app).get(`/api/internal/conversations/${id}/participants`).set(auth);
    expect(res.status).toBe(404);
  });

  it("returns the participants to the realtime service", async () => {
    enableRealtime();
    vi.spyOn(Conversation, "findById").mockImplementation((() => ({
      select: () => leanOf({ participants: [ME, OTHER] }),
    })) as never);
    const res = await request(app)
      .get(`/api/internal/conversations/${id}/participants`)
      .set("Authorization", `Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ participants: [ME, OTHER.toString()] });
  });
});

describe("POST /api/messages/:id/read", () => {
  const convoId = oid();

  it("requires a login", async () => {
    expect((await request(app).post(`/api/messages/${convoId}/read`)).status).toBe(401);
  });

  it("clears the unread count and tells the sender it was seen", async () => {
    enableRealtime();
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: { [ME]: 3 },
      })) as never);
    const update = vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).post(`/api/messages/${convoId}/read`).set(auth);
    expect(res.status).toBe(204);
    expect(update).toHaveBeenCalledWith(
      { _id: convoId.toString() },
      { $set: { [`unread.${ME}`]: 0 } },
    );
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body).toMatchObject({
      to: [OTHER.toString()],
      event: "message:read",
      payload: { conversationId: convoId.toString(), readerId: ME },
    });
  });

  it("does nothing when there was nothing unread", async () => {
    const update = vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: {},
      })) as never);
    expect((await request(app).post(`/api/messages/${convoId}/read`).set(auth)).status).toBe(204);
    expect(update).not.toHaveBeenCalled();
  });

  it("404 for a conversation that is not yours", async () => {
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({ _id: convoId, participants: [OTHER, oid()], lastMessageAt: new Date() })) as never);
    expect((await request(app).post(`/api/messages/${convoId}/read`).set(auth)).status).toBe(404);
  });
});

describe("non-blocking realtime pushes", () => {
  it("resolves notify() and POST /api/messages/:id/read before a hanging fetch settles", async () => {
    enableRealtime();
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);

    vi.spyOn(Notification, "updateOne").mockResolvedValue({} as never);

    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: { [ME]: 1 },
      })) as never);
    vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);

    const raceTimeout = <T>(p: Promise<T>) =>
      Promise.race([
        p,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("timed out waiting for hanging fetch")), 50),
        ),
      ]);

    await expect(
      raceTimeout(
        notify({
          user: OTHER,
          actor: ME,
          actorName: "me",
          muted: false,
          type: "like",
          post: oid(),
        }),
      ),
    ).resolves.toBeUndefined();

    const res = await raceTimeout(request(app).post(`/api/messages/${convoId}/read`).set(auth));
    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("delivers message:new emits for one conversation in send order even when the first emit lags", async () => {
    enableRealtime();
    let releaseFirst!: () => void;
    const firstEmitGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const sentTexts: string[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(init?.body as string) as {
        payload?: { message?: { text?: string } };
      };
      const text = payload.payload?.message?.text ?? "";
      if (sentTexts.length === 0) {
        await firstEmitGate;
      }
      sentTexts.push(text);
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
      })) as never);
    vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(User, "findById").mockImplementation((() => ({
      select: () => leanOf({ banned: false }),
    })) as never);
    vi.spyOn(Block, "exists").mockResolvedValue(null as never);
    vi.spyOn(Message, "create").mockImplementation((async (doc: { text: string }) => {
      const m = {
        _id: oid(),
        conversation: convoId,
        sender: ME,
        text: doc.text,
        createdAt: new Date(),
      };
      return { ...m, toObject: () => m };
    }) as never);

    const resA = await request(app)
      .post(`/api/messages/${convoId}`)
      .set(auth)
      .send({ text: "first" });
    expect(resA.status).toBe(201);

    const resB = await request(app)
      .post(`/api/messages/${convoId}`)
      .set(auth)
      .send({ text: "second" });
    expect(resB.status).toBe(201);

    // First emit is still pending; second emit must not have started yet.
    await new Promise((r) => setTimeout(r, 15));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    releaseFirst();
    await new Promise((r) => setTimeout(r, 25));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentTexts).toEqual(["first", "second"]);
  });
});
