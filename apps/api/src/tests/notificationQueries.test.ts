import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendNotification = vi.hoisted(() => vi.fn());
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification } }));

const { createApp } = await import("../app.js");
const { env } = await import("../config/env.js");
const { Block } = await import("../models/Block.js");
const { Bookmark } = await import("../models/Bookmark.js");
const { Comment } = await import("../models/Comment.js");
const { Follow } = await import("../models/Follow.js");
const { Like } = await import("../models/Like.js");
const { Notification } = await import("../models/Notification.js");
const { Post } = await import("../models/Post.js");
const { PushSubscription } = await import("../models/PushSubscription.js");
const { User } = await import("../models/User.js");
const { signAccessToken } = await import("../utils/tokens.js");
const { call } = await import("./helpers.js");

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = oid();
const OTHER = oid();
const POST = oid();
const token = signAccessToken(ME.toString());

/** A query stand-in: every chained call returns itself, and awaiting it or lean() gives `value`. */
function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate", "collation"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

/**
 * What the other person has on me, in whichever way it is asked. Returns how often it was asked;
 * the opposite question (what I have on them, for the profile) does not count.
 */
function theyHaveOnMe(kind: "mute" | "block" | null) {
  const exists = vi
    .spyOn(Block, "exists")
    .mockImplementation(((filter: { kind?: string }) =>
      Promise.resolve(
        kind && (!filter.kind || filter.kind === kind) ? { _id: oid() } : null,
      )) as never);
  const findOne = vi.spyOn(Block, "findOne").mockReturnValue(chain(kind && { _id: oid(), kind }));
  return () =>
    [...exists.mock.calls, ...findOne.mock.calls].filter(
      ([filter]) => String((filter as { blocker?: unknown }).blocker) === String(OTHER),
    ).length;
}

let accounts: { mock: { calls: unknown[][] } };
let upsert: { mock: { calls: unknown[][] } };
let create: { mock: { calls: unknown[][] } };

beforeEach(() => {
  (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = "pub";
  (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = "priv";
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({});

  const me = { _id: ME, username: "amy", avatarUrl: null, plusUntil: null, createdAt: new Date() };
  const them = { _id: OTHER, username: "sam", banned: false, createdAt: new Date() };
  accounts = vi
    .spyOn(User, "findById")
    .mockImplementation(((id: unknown) => chain(String(id) === String(ME) ? me : them)) as never);
  vi.spyOn(User, "findOne").mockReturnValue(chain(them));
  vi.spyOn(Post, "findById").mockReturnValue(chain({ _id: POST, author: OTHER }));
  vi.spyOn(Post, "findOneAndUpdate").mockReturnValue(
    chain({ _id: POST, author: them, content: "hello", likeCount: 1, createdAt: new Date() }),
  );
  vi.spyOn(Post, "updateOne").mockResolvedValue({} as never);
  vi.spyOn(Like, "findOneAndDelete").mockResolvedValue(null as never);
  vi.spyOn(Like, "create").mockResolvedValue({} as never);
  vi.spyOn(Like, "find").mockReturnValue(chain([{ post: POST }]));
  vi.spyOn(Bookmark, "find").mockReturnValue(chain([]));
  vi.spyOn(Comment, "create").mockResolvedValue({ _id: oid() } as never);
  vi.spyOn(Comment, "findById").mockReturnValue(
    chain({ _id: oid(), post: POST, author: me, content: "hi", createdAt: new Date() }),
  );
  vi.spyOn(Follow, "findOneAndDelete").mockResolvedValue(null as never);
  vi.spyOn(Follow, "create").mockResolvedValue({} as never);
  vi.spyOn(Follow, "exists").mockResolvedValue(null as never);
  vi.spyOn(PushSubscription, "find").mockReturnValue(
    chain([
      { _id: "s1", endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "p", auth: "a" },
    ]),
  );
  upsert = vi.spyOn(Notification, "updateOne").mockResolvedValue({} as never);
  create = vi.spyOn(Notification, "create").mockResolvedValue({} as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = undefined;
  (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = undefined;
});

const actions = [
  {
    name: "like",
    send: () => call(app, "post", `/api/posts/${POST}/like`, token),
    push: { body: "@amy liked your post", url: `/posts/${POST}`, tag: `social-like-${POST}` },
  },
  {
    name: "comment",
    send: () => call(app, "post", `/api/posts/${POST}/comments`, token).send({ content: "hi" }),
    push: {
      body: "@amy commented on your post",
      url: `/posts/${POST}`,
      tag: `social-comment-${POST}`,
    },
  },
  {
    name: "follow",
    send: () => call(app, "post", "/api/users/sam/follow", token),
    push: { body: "@amy started following you", url: "/u/amy", tag: `social-follow-${ME}` },
  },
];

describe.each(actions)("the notification of a $name", ({ send, push }) => {
  const saved = () => upsert.mock.calls.length + create.mock.calls.length;

  it("asks for the block once and does not look up the person who did it again", async () => {
    const blockQueries = theyHaveOnMe(null);

    expect((await send()).status).toBeLessThan(300);

    expect(saved()).toBe(1);
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
    expect(blockQueries()).toBe(1);
    // Once in requireActive, and never for the name in the push text.
    expect(accounts.mock.calls.filter(([id]) => String(id) === String(ME))).toHaveLength(1);
    expect(JSON.parse(sendNotification.mock.calls[0]![1] as string)).toEqual({
      title: "Commune",
      ...push,
    });
  });

  it("is not created for someone who muted them, and the action still works", async () => {
    theyHaveOnMe("mute");
    expect((await send()).status).toBeLessThan(300);
    expect(saved()).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("is not created for someone who blocked them", async () => {
    theyHaveOnMe("block");
    expect((await send()).status).toBe(403);
    expect(saved()).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
