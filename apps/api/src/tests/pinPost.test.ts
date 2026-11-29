import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Bookmark } from "../models/Bookmark.js";
import { Like } from "../models/Like.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { signAccessToken } from "../utils/tokens.js";
import { call, mockUser } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const OTHER = "507f1f77bcf86cd799439099";
const POST_ID = "507f1f77bcf86cd799439012";
const token = signAccessToken(ME);

afterEach(() => {
  vi.restoreAllMocks();
});

function mockStoredPost(author: string) {
  const row = {
    _id: new mongoose.Types.ObjectId(POST_ID),
    author: new mongoose.Types.ObjectId(author),
  };
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.lean = () => Promise.resolve(row);
  vi.spyOn(Post, "findById").mockImplementation((() => chain) as never);
}

describe("PUT /api/posts/:id/pin", () => {
  it("requires a login", async () => {
    const res = await call(app, "put", `/api/posts/${POST_ID}/pin`);
    expect(res.status).toBe(401);
  });

  it("pins your own post to your profile", async () => {
    mockUser({ role: "user", banned: false });
    mockStoredPost(ME);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "put", `/api/posts/${POST_ID}/pin`, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pinned: true });
    expect(update).toHaveBeenCalledWith(
      { _id: ME },
      { $set: { pinnedPost: new mongoose.Types.ObjectId(POST_ID) } },
    );
  });

  it("refuses to pin someone else's post", async () => {
    mockUser({ role: "user", banned: false });
    mockStoredPost(OTHER);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "put", `/api/posts/${POST_ID}/pin`, token);
    expect(res.status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses a suspended account", async () => {
    mockUser({ role: "user", banned: true });
    const res = await call(app, "put", `/api/posts/${POST_ID}/pin`, token);
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/posts/:id/pin", () => {
  it("removes the pin only when this post is the pinned one", async () => {
    mockUser({ role: "user", banned: false });
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await call(app, "delete", `/api/posts/${POST_ID}/pin`, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pinned: false });
    expect(update).toHaveBeenCalledWith(
      { _id: ME, pinnedPost: POST_ID },
      { $set: { pinnedPost: null } },
    );
  });
});

describe("GET /api/users/:username/posts with a pinned post", () => {
  const author = {
    _id: new mongoose.Types.ObjectId(OTHER),
    username: "sam",
    createdAt: new Date(),
  };
  const stored = (id: string, content: string) => ({
    _id: new mongoose.Types.ObjectId(id),
    content,
    author,
    likeCount: 0,
    commentCount: 0,
    createdAt: new Date(),
  });
  const PINNED = "507f1f77bcf86cd7994390aa";
  const NEWER = "507f1f77bcf86cd7994390bb";

  const rows = (value: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["sort", "limit", "populate", "select", "collation"])
      chain[name] = () => chain;
    chain.lean = () => Promise.resolve(value);
    return chain;
  };

  it("shows the pinned post first, once, and flags it", async () => {
    mockUser({ role: "user", banned: false });
    vi.spyOn(User, "findOne").mockReturnValue(
      rows({
        _id: author._id,
        username: "sam",
        pinnedPost: new mongoose.Types.ObjectId(PINNED),
      }) as never,
    );
    const find = vi.spyOn(Post, "find").mockReturnValue(rows([stored(NEWER, "newer")]) as never);
    vi.spyOn(Post, "findOne").mockReturnValue(rows(stored(PINNED, "pinned")) as never);
    vi.spyOn(Like, "find").mockReturnValue(rows([]) as never);
    vi.spyOn(Bookmark, "find").mockReturnValue(rows([]) as never);

    const res = await call(app, "get", "/api/users/sam/posts", token);
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { content: string }) => p.content)).toEqual(["pinned", "newer"]);
    expect(res.body.items[0].pinned).toBe(true);
    expect(res.body.items[1].pinned).toBeUndefined();
    // The ordinary list leaves the pinned post out so it never appears twice.
    expect((find.mock.calls as unknown[][])[0]?.[0]).toMatchObject({
      _id: { $ne: new mongoose.Types.ObjectId(PINNED) },
    });
  });
});
