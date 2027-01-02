import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Bookmark } from "../models/Bookmark.js";
import { Community } from "../models/Community.js";
import { Like } from "../models/Like.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const [ME, AUTHOR, POST, GROUP] = [oid(), oid(), oid(), oid()];
const token = signAccessToken(ME.toString());
const like = () => call(app, "post", `/api/posts/${POST}/like`, token);

/**
 * The models are real here and only the collections below them are replaced, so every command that
 * would travel to the database is listed, including the ones Mongoose sends for `populate`.
 */
let commands: string[];
let post: Record<string, unknown> | null;
let liked: boolean;

function stub(model: mongoose.Model<never>, method: string, answer: (...args: never[]) => unknown) {
  const name = `${model.collection.name}.${method}`;
  const spy = vi.spyOn(model.collection as never, method as never) as unknown as Mock;
  return spy.mockImplementation((...args: never[]) => {
    commands.push(name);
    const value = answer(...args);
    return method === "find" ? { toArray: async () => value } : Promise.resolve(value);
  });
}

beforeEach(() => {
  // The shared setup replaces some model methods; these tests need the real ones.
  vi.restoreAllMocks();
  commands = [];
  liked = false;
  post = {
    _id: POST,
    author: AUTHOR,
    community: GROUP,
    content: "hello",
    likeCount: 4,
    commentCount: 0,
    createdAt: new Date(),
  };

  const users = [ME, AUTHOR].map((_id) => ({ _id, username: _id.equals(ME) ? "amy" : "sam" }));
  const as = (model: unknown) => model as mongoose.Model<never>;
  stub(as(User), "findOne", (f: { _id: mongoose.Types.ObjectId }) =>
    users.find((u) => u._id.equals(f._id)),
  );
  stub(as(User), "find", () => users.filter((u) => u._id.equals(post?.author as string)));
  stub(as(Community), "find", () => [{ _id: GROUP, slug: "cats", name: "Cats" }]);
  stub(as(Block), "findOne", () => null);
  stub(as(Bookmark), "find", () => []);
  stub(as(Notification), "updateOne", () => ({ acknowledged: true }));

  // A copy each time, as from a database: populate writes into what it gets.
  const read = () => post && { ...post };
  const change = (update: { $inc: { likeCount: number } }) => {
    if (post) post.likeCount = (post.likeCount as number) + update.$inc.likeCount;
    return read();
  };
  stub(as(Post), "findOne", read);
  stub(as(Post), "updateOne", (_f, update) => change(update));
  stub(as(Post), "findOneAndUpdate", (_f, update) => change(update));
  stub(as(Like), "find", () => (liked ? [{ _id: oid(), post: POST }] : []));
  stub(as(Like), "findOneAndDelete", () => {
    const row = liked ? { _id: oid(), post: POST, user: ME } : null;
    liked = false;
    return row;
  });
  stub(as(Like), "insertOne", () => {
    liked = true;
    return { acknowledged: true };
  });
});

describe("POST /api/posts/:id/like", () => {
  it("likes a post with nine commands", async () => {
    // My own post, so that no notification is in the list.
    post!.author = ME;

    const res = await like();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: POST.toString(),
      likedByMe: true,
      likeCount: 5,
      bookmarkedByMe: false,
      author: { username: "amy" },
      community: { slug: "cats", name: "Cats" },
    });
    expect(commands).toEqual([
      "users.findOne", // the signed-in account
      "likes.findOneAndDelete",
      "posts.findOne", // whose post it is
      "blocks.findOne",
      "likes.insertOne",
      "posts.findOneAndUpdate", // the count, and the post for the answer
      "users.find", // its author
      "communities.find",
      "bookmarks.find",
    ]);
  });

  it("unlikes a post with six commands", async () => {
    liked = true;

    const res = await like();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ likedByMe: false, likeCount: 3, author: { username: "sam" } });
    expect(commands).toEqual([
      "users.findOne",
      "likes.findOneAndDelete",
      "posts.findOneAndUpdate",
      "users.find",
      "communities.find",
      "bookmarks.find",
    ]);
  });

  it("answers without waiting for the notification", async () => {
    const saved = stub(Notification as never, "updateOne", () => new Promise(() => {}));

    const res = await like();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ likedByMe: true, likeCount: 5 });
    await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    const [filter] = saved.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(filter).toMatchObject({ user: AUTHOR, actor: ME, type: "like", post: POST });
  });

  it("gives the same answer when the notification fails", async () => {
    const saved = stub(Notification as never, "updateOne", () =>
      Promise.reject(new Error("no database")),
    );

    const res = await like();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ likedByMe: true, likeCount: 5 });
    await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  });

  it("counts one like when two requests create it at the same time", async () => {
    // Both requests find nothing to remove; the unique index lets only the first insert through.
    stub(Like as never, "findOneAndDelete", () => null);
    stub(Like as never, "insertOne", () => {
      if (liked) throw Object.assign(new Error("duplicate key"), { code: 11000 });
      liked = true;
      return { acknowledged: true };
    });

    const answers = await Promise.all([like(), like()]);

    for (const res of answers) {
      expect(res.status).toBe(200);
      expect(res.body.likedByMe).toBe(true);
    }
    expect(post!.likeCount).toBe(5);
    await vi.waitFor(() => expect(commands).toContain("notifications.updateOne"));
    expect(commands.filter((c) => c === "notifications.updateOne")).toHaveLength(1);
  });

  it("is a 404 when the post does not exist, and saves no like", async () => {
    post = null;
    expect((await like()).status).toBe(404);
    expect(commands).not.toContain("likes.insertOne");
  });
});
