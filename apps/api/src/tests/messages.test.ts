import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contactSchema, sendMessageSchema } from "@commune/shared";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Conversation } from "../models/Conversation.js";
import { ContactMessage } from "../models/ContactMessage.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = oid().toString();
const OTHER = oid();
const auth = { Authorization: `Bearer ${signAccessToken(ME)}` };

afterEach(() => vi.restoreAllMocks());

const leanOf = (value: unknown) => ({ lean: () => Promise.resolve(value) });
const findOne = (user: unknown) =>
  vi
    .spyOn(User, "findOne")
    .mockImplementation((() => ({ collation: () => leanOf(user) })) as never);

describe("schemas", () => {
  it("trim and bound message text", () => {
    expect(sendMessageSchema.parse({ text: "  hi  " }).text).toBe("hi");
    expect(sendMessageSchema.safeParse({ text: "   " }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ text: "x".repeat(1001) }).success).toBe(false);
  });
  it("contact form needs a real email and message", () => {
    const ok = { name: "Sam", email: "SAM@Example.com", message: "Hello there, friend" };
    expect(contactSchema.parse(ok).email).toBe("sam@example.com");
    expect(contactSchema.safeParse({ ...ok, email: "nope" }).success).toBe(false);
    expect(contactSchema.safeParse({ ...ok, message: "short" }).success).toBe(false);
  });
});

describe("message routes", () => {
  it("require a login", async () => {
    expect((await request(app).get("/api/messages")).status).toBe(401);
    expect((await request(app).get("/api/messages/unread-count")).status).toBe(401);
    expect((await request(app).post("/api/messages/with/sam").send({ text: "hi" })).status).toBe(
      401,
    );
  });

  it("reject empty messages before touching the database", async () => {
    const res = await request(app).post("/api/messages/with/sam").set(auth).send({ text: " " });
    expect(res.status).toBe(400);
  });

  it("refuse to message yourself", async () => {
    findOne({ _id: new mongoose.Types.ObjectId(ME), username: "myself", banned: false });
    const res = await request(app).post("/api/messages/with/myself").set(auth).send({ text: "hi" });
    expect(res.status).toBe(400);
  });

  it("refuse to message a suspended account", async () => {
    findOne({ _id: OTHER, username: "sam", banned: true });
    const res = await request(app).post("/api/messages/with/sam").set(auth).send({ text: "hi" });
    expect(res.status).toBe(403);
  });

  it("start a conversation with a stable pair key and count the unread for the recipient", async () => {
    findOne({ _id: OTHER, username: "sam", banned: false });
    const convoId = oid();
    const upsert = vi
      .spyOn(Conversation, "findOneAndUpdate")
      .mockImplementation((() =>
        leanOf({ _id: convoId, participants: [ME, OTHER], lastMessageAt: new Date() })) as never);
    vi.spyOn(Message, "create").mockResolvedValue({
      _id: oid(),
      conversation: convoId,
      sender: ME,
      text: "hello",
      createdAt: new Date(),
      toObject() {
        return this;
      },
    } as never);
    const update = vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).post("/api/messages/with/sam").set(auth).send({ text: "hello" });
    expect(res.status).toBe(201);
    expect(res.body.conversationId).toBe(convoId.toString());
    expect(res.body.message.text).toBe("hello");

    const key = (upsert.mock.calls[0] as unknown as [{ key: string }])[0].key;
    expect(key).toBe([ME, OTHER.toString()].sort().join(":"));
    const change = (
      update.mock.calls[0] as unknown as [unknown, { $inc: Record<string, number> }]
    )[1];
    expect(change.$inc).toEqual({ [`unread.${OTHER.toString()}`]: 1 });
  });

  it("list conversations, leaving out suspended and blocked people", async () => {
    const [fine, suspended, blocked] = [oid(), oid(), oid()];
    const convo = (other: mongoose.Types.ObjectId) => ({
      _id: oid(),
      participants: [ME, other],
      lastMessageAt: new Date(),
    });
    vi.spyOn(Conversation, "find").mockImplementation((() => ({
      sort: () => ({ limit: () => leanOf([convo(fine), convo(suspended), convo(blocked)]) }),
    })) as never);
    vi.spyOn(User, "find").mockImplementation((() => ({
      select: () =>
        leanOf([
          { _id: fine, username: "SamRivers", banned: false },
          { _id: suspended, username: "gone", banned: true },
          { _id: blocked, username: "blocked_one", banned: false },
        ]),
    })) as never);
    vi.spyOn(Block, "find").mockImplementation((() => ({
      select: () => leanOf([{ blocked }]),
    })) as never);

    const res = await request(app).get("/api/messages").set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    // Shown lowercase, even for a name saved before the lowercase rule.
    expect(res.body[0].other.username).toBe("samrivers");
  });

  it("count unread conversations, leaving out suspended, blocked, and missing people", async () => {
    const [fine, suspended, blocked, missing] = [oid(), oid(), oid(), oid()];
    const convo = (other: mongoose.Types.ObjectId) => ({
      _id: oid(),
      participants: [ME, other],
    });
    vi.spyOn(Conversation, "find").mockImplementation((() => ({
      select: () => leanOf([convo(fine), convo(suspended), convo(blocked), convo(missing)]),
    })) as never);
    vi.spyOn(User, "find").mockImplementation((() => ({
      select: () =>
        leanOf([
          { _id: fine, username: "sam", banned: false },
          { _id: suspended, username: "gone", banned: true },
          { _id: blocked, username: "blocked_one", banned: false },
        ]),
    })) as never);
    vi.spyOn(Block, "find").mockImplementation((() => ({
      select: () => leanOf([{ blocked }]),
    })) as never);

    const res = await request(app).get("/api/messages/unread-count").set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 1 });
  });

  it("hide other people's conversations (404, not 403)", async () => {
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({ _id: oid(), participants: [oid(), oid()], lastMessageAt: new Date() })) as never);
    const id = oid().toString();
    expect((await request(app).get(`/api/messages/${id}`).set(auth)).status).toBe(404);
    expect(
      (await request(app).post(`/api/messages/${id}`).set(auth).send({ text: "hi" })).status,
    ).toBe(404);
  });

  it("404 on malformed conversation ids", async () => {
    expect((await request(app).get("/api/messages/not-an-id").set(auth)).status).toBe(404);
  });

  it("list messages oldest first, with a cursor when there are more", async () => {
    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: { [ME]: 2 },
      })) as never);
    const base = Date.parse("2026-10-26T10:00:00Z");
    const deletedAt = new Date("2026-10-26T10:00:02Z");
    const rows = [3, 2, 1].map((i) => ({
      _id: oid(),
      conversation: convoId,
      sender: OTHER,
      text: i === 2 ? "private deleted text" : `m${i}`,
      ...(i === 2 ? { deletedAt } : {}),
      createdAt: new Date(base + i * 1000),
    }));
    vi.spyOn(Message, "find").mockImplementation((() => ({
      sort: () => ({ limit: () => leanOf(rows) }),
    })) as never);
    const update = vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).get(`/api/messages/${convoId}?limit=2`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.items.map((m: { text: string }) => m.text)).toEqual(["", "m3"]);
    expect(res.body.items[0]).toMatchObject({ text: "", deletedAt: deletedAt.toISOString() });
    expect(JSON.stringify(res.body)).not.toContain("private deleted text");
    expect(res.body.nextCursor).toBe(rows[1]!._id.toString());
    // reading the latest page clears the unread counter
    expect(update).toHaveBeenCalledWith(
      { _id: convoId.toString() },
      { $set: { [`unread.${ME}`]: 0 } },
    );
  });

  it("walks every page without skipping when messages share a timestamp", async () => {
    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: {},
      })) as never);
    // Seven messages, all with the same millisecond. Ids increase in creation order.
    const sameTime = new Date("2026-10-26T10:00:00Z");
    const all = Array.from({ length: 7 }, (_, i) => ({
      _id: oid(),
      conversation: convoId,
      sender: OTHER,
      text: `m${i}`,
      createdAt: sameTime,
    }));
    // A small stand-in for the database: honours the _id cursor and the newest-first sort.
    type Filter = { _id?: { $lt: mongoose.Types.ObjectId } };
    const byId = (a: { _id: mongoose.Types.ObjectId }, b: { _id: mongoose.Types.ObjectId }) =>
      b._id.toString().localeCompare(a._id.toString());
    vi.spyOn(Message, "find").mockImplementation(((filter: Filter) => {
      const older = all.filter((m) => !filter._id || m._id.toString() < filter._id.$lt.toString());
      const newestFirst = [...older].sort(byId);
      return { sort: () => ({ limit: (n: number) => leanOf(newestFirst.slice(0, n)) }) };
    }) as never);

    const texts: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const url: string = `/api/messages/${convoId}?limit=3${cursor ? `&cursor=${cursor}` : ""}`;
      const res: {
        status: number;
        body: { items: { text: string }[]; nextCursor: string | null };
      } = await request(app).get(url).set(auth);
      expect(res.status).toBe(200);
      texts.push(...res.body.items.map((m) => m.text));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(texts.sort()).toEqual(all.map((m) => m.text).sort());
  });

  it("catches up with messages after an id, capped at 100, and checks membership", async () => {
    const convoId = oid();
    const afterId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: {},
      })) as never);

    const newer = [
      { _id: oid(), conversation: convoId, sender: OTHER, text: "first", createdAt: new Date() },
      { _id: oid(), conversation: convoId, sender: ME, text: "second", createdAt: new Date() },
    ];
    let capturedFilter: Record<string, unknown> | undefined;
    let capturedLimit: number | undefined;
    vi.spyOn(Message, "find").mockImplementation(((filter: Record<string, unknown>) => {
      capturedFilter = filter;
      return {
        sort: () => ({
          limit: (n: number) => {
            capturedLimit = n;
            return leanOf(newer);
          },
        }),
      };
    }) as never);

    const res = await request(app)
      .get(`/api/messages/${convoId}?after=${afterId}&limit=500`)
      .set(auth);
    // limit=500 is rejected by Zod (max 100).
    expect(res.status).toBe(400);

    const ok = await request(app).get(`/api/messages/${convoId}?after=${afterId}`).set(auth);
    expect(ok.status).toBe(200);
    expect(ok.body.items.map((m: { text: string }) => m.text)).toEqual(["first", "second"]);
    expect(ok.body.nextCursor).toBeNull();
    expect(capturedLimit).toBe(100);
    expect((capturedFilter?._id as { $gt: mongoose.Types.ObjectId }).$gt.toString()).toBe(
      afterId.toString(),
    );

    // Rejects combining cursor and after.
    const both = await request(app)
      .get(`/api/messages/${convoId}?cursor=${afterId}&after=${afterId}`)
      .set(auth);
    expect(both.status).toBe(400);

    // Enforces membership: non-participant gets 404.
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [OTHER, oid()],
        lastMessageAt: new Date(),
        unread: {},
      })) as never);
    const outsider = await request(app).get(`/api/messages/${convoId}?after=${afterId}`).set(auth);
    expect(outsider.status).toBe(404);
  });
  it("soft-delete your own latest message, replace the preview, and keep unread", async () => {
    const convoId = oid();
    const messageId = oid();
    const deletedAt = new Date("2026-10-26T10:00:00Z");
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: { [OTHER.toString()]: 2 },
      })) as never);
    const findOne = vi
      .spyOn(Message, "findOne")
      .mockImplementationOnce((() =>
        leanOf({
          _id: messageId,
          conversation: convoId,
          sender: ME,
          text: "bye",
          createdAt: deletedAt,
        })) as never)
      .mockImplementationOnce((() => ({
        sort: () =>
          leanOf({
            _id: messageId,
            conversation: convoId,
            sender: ME,
            text: "",
            deletedAt,
            createdAt: deletedAt,
          }),
      })) as never);
    const updateMessage = vi
      .spyOn(Message, "updateOne")
      .mockResolvedValue({ modifiedCount: 1 } as never);
    const update = vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).delete(`/api/messages/${convoId}/${messageId}`).set(auth);
    expect(res.status).toBe(204);
    expect(findOne.mock.calls[0]?.[0]).toEqual({
      _id: messageId.toString(),
      conversation: convoId.toString(),
    });
    expect(updateMessage).toHaveBeenCalledWith(
      { _id: messageId, deletedAt: { $exists: false } },
      { $set: { text: "", deletedAt: expect.any(Date) } },
    );
    expect(update).toHaveBeenCalledWith(
      { _id: convoId.toString(), lastMessageAt: { $lte: deletedAt } },
      {
        $set: {
          lastMessageText: "Message deleted",
          lastMessageSender: ME,
          lastMessageAt: deletedAt,
        },
      },
    );
    expect(update.mock.calls).toHaveLength(1);
  });

  it("forbids deleting another person's message", async () => {
    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: {},
      })) as never);
    vi.spyOn(Message, "findOne").mockImplementation((() =>
      leanOf({
        _id: oid(),
        conversation: convoId,
        sender: OTHER,
        text: "not mine",
        createdAt: new Date(),
      })) as never);
    const updateMessage = vi.spyOn(Message, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).delete(`/api/messages/${convoId}/${oid()}`).set(auth);
    expect(res.status).toBe(403);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  it("404 when deleting a missing message", async () => {
    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: {},
      })) as never);
    vi.spyOn(Message, "findOne").mockImplementation((() => leanOf(null)) as never);
    const updateMessage = vi.spyOn(Message, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).delete(`/api/messages/${convoId}/${oid()}`).set(auth);
    expect(res.status).toBe(404);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  it("clear a chat for me only when the other person has not cleared", async () => {
    const convoId = oid();
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: { [ME]: 3 },
      })) as never);
    const update = vi
      .spyOn(Conversation, "findOneAndUpdate")
      .mockImplementation((() => leanOf({ _id: convoId, participants: [ME, OTHER] })) as never);
    vi.spyOn(Message, "countDocuments").mockResolvedValue(0 as never);
    const deleteMany = vi.spyOn(Message, "deleteMany").mockResolvedValue({} as never);

    const res = await request(app).delete(`/api/messages/${convoId}`).set(auth);
    expect(res.status).toBe(204);
    expect(update).toHaveBeenCalledWith(
      { _id: convoId.toString() },
      { $set: { [`clearedAt.${ME}`]: expect.any(Date), [`unread.${ME}`]: 0 } },
      { returnDocument: "after" },
    );
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it("remove old messages from the database when both people cleared", async () => {
    const convoId = oid();
    const otherClearedAt = new Date("2026-10-26T08:00:00Z");
    vi.spyOn(Conversation, "findById").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        lastMessageAt: new Date(),
        unread: {},
        clearedAt: { [OTHER.toString()]: otherClearedAt },
      })) as never);
    vi.spyOn(Conversation, "findOneAndUpdate").mockImplementation((() =>
      leanOf({
        _id: convoId,
        participants: [ME, OTHER],
        clearedAt: { [OTHER.toString()]: otherClearedAt },
      })) as never);
    vi.spyOn(Message, "countDocuments").mockResolvedValue(0 as never);
    vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);
    const deleteMany = vi.spyOn(Message, "deleteMany").mockResolvedValue({} as never);
    vi.spyOn(Message, "findOne").mockImplementation((() => ({
      sort: () => leanOf(null),
    })) as never);

    const res = await request(app).delete(`/api/messages/${convoId}`).set(auth);
    expect(res.status).toBe(204);
    expect(deleteMany).toHaveBeenCalledWith({
      conversation: convoId.toString(),
      createdAt: { $lte: otherClearedAt },
    });
  });
});

describe("POST /api/contact", () => {
  const body = { name: "Sam", email: "sam@example.com", message: "I love this site, thanks" };

  it("saves a valid message", async () => {
    const create = vi.spyOn(ContactMessage, "create").mockResolvedValue({} as never);
    const res = await request(app).post("/api/contact").send(body);
    expect(res.status).toBe(201);
    expect(create).toHaveBeenCalledOnce();
  });

  it("silently ignores bots that fill the honeypot", async () => {
    const create = vi.spyOn(ContactMessage, "create").mockResolvedValue({} as never);
    const res = await request(app)
      .post("/api/contact")
      .send({ ...body, website: "http://spam.example" });
    expect(res.status).toBe(201);
    expect(create).not.toHaveBeenCalled();
  });

  it("validates input", async () => {
    expect(
      (
        await request(app)
          .post("/api/contact")
          .send({ ...body, email: "x" })
      ).status,
    ).toBe(400);
  });
});
