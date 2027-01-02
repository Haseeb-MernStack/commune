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

  type Stored = Omit<ReturnType<typeof stored>, "author"> & { author: unknown };

  /** A profile with a pinned post, answering slowly enough to see which queries overlap. */
  const profile = (newer: Stored[], pinned: Stored | null) => {
    const log: string[] = [];
    const query = (name: string, value: Stored | Stored[] | null) => () => {
      const chain = rows(value);
      let answer = value;
      chain.populate = (path: string) => {
        log.push(`${name}: populate ${path}`);
        if (path === "author" && answer && !Array.isArray(answer)) answer = { ...answer, author };
        return chain;
      };
      chain.lean = async () => {
        log.push(`${name}: sent`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push(`${name}: answered`);
        return answer;
      };
      return chain;
    };
    mockUser({ role: "user", banned: false });
    vi.spyOn(User, "findOne").mockReturnValue(
      rows({
        _id: author._id,
        username: "sam",
        avatarUrl: "https://example.com/sam.png",
        passwordHash: "secret",
        pinnedPost: new mongoose.Types.ObjectId(PINNED),
      }) as never,
    );
    vi.spyOn(Post, "find").mockImplementation(query("page", newer) as never);
    vi.spyOn(Post, "findOne").mockImplementation(query("pinned", pinned) as never);
    vi.spyOn(Like, "find").mockReturnValue(rows([]) as never);
    vi.spyOn(Bookmark, "find").mockReturnValue(rows([]) as never);
    return log;
  };
  // What the database holds: the author is only an id until it is populated.
  const storedPin = { ...stored(PINNED, "pinned"), author: author._id };

  it("reads the pinned post at the same time as the first page", async () => {
    const log = profile([stored(NEWER, "newer")], storedPin);
    const res = await call(app, "get", "/api/users/sam/posts", token);
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { content: string }) => p.content)).toEqual(["pinned", "newer"]);

    expect(Post.find).toHaveBeenCalledTimes(1);
    expect(Post.findOne).toHaveBeenCalledTimes(1);
    // Both are sent before either answers.
    expect(log.filter((entry) => !entry.includes("populate")).slice(0, 2)).toEqual([
      "page: sent",
      "pinned: sent",
    ]);
  });

  it("uses the profile that is already loaded as the author of the pinned post", async () => {
    const log = profile([], storedPin);
    const res = await call(app, "get", "/api/users/sam/posts", token);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].author).toEqual({
      id: OTHER,
      username: "sam",
      avatarUrl: "https://example.com/sam.png",
      plus: false,
    });
    expect(log.filter((entry) => entry.includes("populate author"))).toEqual([
      "page: populate author",
    ]);
  });

  it("does not read the pinned post for a later page", async () => {
    profile([stored(NEWER, "older")], storedPin);
    const res = await call(app, "get", `/api/users/sam/posts?cursor=${PINNED}`, token);
    expect(res.body.items.map((p: { content: string }) => p.content)).toEqual(["older"]);
    expect(Post.findOne).not.toHaveBeenCalled();
  });

  it("shows the page without a pinned post that no longer exists", async () => {
    profile([stored(NEWER, "newer")], null);
    const res = await call(app, "get", "/api/users/sam/posts", token);
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { content: string }) => p.content)).toEqual(["newer"]);
  });
});
