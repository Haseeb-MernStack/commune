// Share the route tests' environment without installing their model stubs.
import "../tests/environment.js";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Comment } from "../models/Comment.js";
import { Follow } from "../models/Follow.js";
import { Like } from "../models/Like.js";
import { Message } from "../models/Message.js";
import { Post } from "../models/Post.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { mongoUri, useTestDatabase } from "./database.js";

const api = request(createApp());
const password = "correct-horse-battery";

async function register(username: string) {
  const email = `${username}@example.com`;
  const { body } = await api
    .post("/api/auth/register")
    .send({ username, email, password })
    .expect(201);
  return { id: body.user.id as string, email, auth: `Bearer ${body.accessToken}` };
}

describe.skipIf(!mongoUri)("API flows on a real MongoDB", () => {
  useTestDatabase();

  it("registers, signs in and deletes the same account", async () => {
    const { id, email } = await register("sam");
    expect(await User.exists({ _id: id, email })).toBeTruthy();

    const { body } = await api.post("/api/auth/login").send({ email, password }).expect(200);
    expect(body.user.id).toBe(id);
    expect(await RefreshToken.exists({ user: id })).toBeTruthy();
    await api
      .delete("/api/users/me")
      .set("Authorization", `Bearer ${body.accessToken}`)
      .send({ confirm: "sam", password })
      .expect(204);
    // Deletion preserves an anonymized record and revokes all sessions.
    const deleted = await User.findById(id).lean();
    expect(deleted).toMatchObject({ banned: true });
    expect(deleted?.email).not.toBe(email);
    expect(deleted?.username).not.toBe("sam");
    expect(await RefreshToken.exists({ user: id })).toBeNull();
  });

  it("changes the password, which ends every session but the new one", async () => {
    const { email } = await register("kim");
    const newPassword = "another-horse-battery";
    const other = await api.post("/api/auth/login").send({ email, password }).expect(200);
    const here = await api.post("/api/auth/login").send({ email, password }).expect(200);
    const refresh = (from: typeof here) =>
      api.post("/api/auth/refresh").set("Cookie", from.get("Set-Cookie")![0]!.split(";")[0]!);

    const changed = await api
      .post("/api/me/password")
      .set("Authorization", `Bearer ${here.body.accessToken}`)
      .send({ currentPassword: password, newPassword })
      .expect(200);
    await refresh(other).expect(401);
    await refresh(here).expect(401);
    await refresh(changed).expect(200);
    await api.post("/api/auth/login").send({ email, password }).expect(401);
    await api.post("/api/auth/login").send({ email, password: newPassword }).expect(200);
  });

  it("refuses an old session that is still stored after a password change", async () => {
    const { email } = await register("nora");
    const other = await api.post("/api/auth/login").send({ email, password }).expect(200);
    const here = await api.post("/api/auth/login").send({ email, password }).expect(200);
    const refresh = (from: typeof here) =>
      api.post("/api/auth/refresh").set("Cookie", from.get("Set-Cookie")![0]!.split(";")[0]!);

    // The same state as a refresh that stores its new token just after the others were deleted.
    const remove = vi.spyOn(RefreshToken, "deleteMany").mockRejectedValueOnce(new Error("busy"));
    const changed = await api
      .post("/api/me/password")
      .set("Authorization", `Bearer ${here.body.accessToken}`)
      .send({ currentPassword: password, newPassword: "another-horse-battery" })
      .expect(200);
    remove.mockRestore();
    await refresh(other).expect(401);
    const next = await refresh(changed).expect(200);
    await refresh(next).expect(200);
  });

  it("keeps post counters in sync with comments, likes and unlikes", async () => {
    const author = await register("alex");
    const reader = await register("joan");
    const { body } = await api
      .post("/api/posts")
      .set("Authorization", author.auth)
      .send({ content: "Hello" })
      .expect(201);
    const post = body.id;
    expect(await Post.exists({ _id: post, author: author.id, content: "Hello" })).toBeTruthy();

    await api
      .post(`/api/posts/${post}/comments`)
      .set("Authorization", reader.auth)
      .send({ content: "Welcome" })
      .expect(201);
    expect(await Comment.exists({ post, author: reader.id, content: "Welcome" })).toBeTruthy();

    for (const likeCount of [1, 0]) {
      await api.post(`/api/posts/${post}/like`).set("Authorization", reader.auth).expect(200);
      expect(await Like.countDocuments({ post, user: reader.id })).toBe(likeCount);
      expect(await Post.findById(post).lean()).toMatchObject({ commentCount: 1, likeCount });
    }
  });

  it("ends a follow and prevents further messages after a block", async () => {
    const sender = await register("lee");
    const recipient = await register("dana");
    const follow = { follower: sender.id, following: recipient.id };
    await api.post("/api/users/dana/follow").set("Authorization", sender.auth).expect(200);
    expect(await Follow.exists(follow)).toBeTruthy();

    const send = () =>
      api.post("/api/messages/with/dana").set("Authorization", sender.auth).send({ text: "Hi" });
    const { body } = await send().expect(201);
    expect(
      await Message.exists({ conversation: body.conversationId, sender: sender.id, text: "Hi" }),
    ).toBeTruthy();

    await api
      .put("/api/users/lee/block")
      .set("Authorization", recipient.auth)
      .send({ kind: "block" })
      .expect(204);
    expect(await Follow.exists(follow)).toBeNull();
    await send().expect(403);
    expect(await Message.countDocuments({ sender: sender.id })).toBe(1);
  });
});
