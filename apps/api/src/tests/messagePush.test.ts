import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Conversation } from "../models/Conversation.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";

// Push is switched on so the notification path runs.
vi.mock("../services/pushService.js", () => ({
  pushConfigured: () => true,
  pushToUser: vi.fn().mockResolvedValue(undefined),
}));

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = oid().toString();
const OTHER = oid();
const auth = { Authorization: `Bearer ${signAccessToken(ME)}` };

afterEach(() => vi.restoreAllMocks());

const leanOf = (value: unknown) => ({ lean: () => Promise.resolve(value) });

describe("message push is best effort", () => {
  it("still answers 201 with the saved message when the sender lookup fails", async () => {
    vi.spyOn(User, "findOne").mockImplementation((() => ({
      collation: () => leanOf({ _id: OTHER, username: "sam", banned: false }),
    })) as never);
    const convoId = oid();
    vi.spyOn(Conversation, "findOneAndUpdate").mockImplementation((() =>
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
    vi.spyOn(Conversation, "updateOne").mockResolvedValue({} as never);
    // The database fails only for the push helper's sender lookup (the auth lookup still works).
    vi.spyOn(User, "findById").mockImplementation((() => ({
      select: (fields: string) => ({
        lean: () =>
          fields === "username"
            ? Promise.reject(new Error("db down"))
            : // The auth lookup: an active regular user.
              Promise.resolve({ username: "test_user", role: "user", banned: false }),
      }),
    })) as never);

    const res = await request(app).post("/api/messages/with/sam").set(auth).send({ text: "hello" });
    expect(res.status).toBe(201);
    expect(res.body.message.text).toBe("hello");
  });
});
