import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Follow } from "../models/Follow.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { cache } from "../services/cache.js";
import { computeSuggestions, forgetSuggestions } from "../services/suggestions.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = "507f1f77bcf86cd799439011";

afterEach(() => vi.restoreAllMocks());

function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["sort", "limit", "select", "collation"]) q[m] = vi.fn(() => q);
  q.lean = () => Promise.resolve(value);
  return q;
}

type Id = mongoose.Types.ObjectId;

interface World {
  /** Authors of recent posts, newest post first (repeats allowed). */
  posts: Id[];
  /** People the viewer follows. */
  following?: Id[];
  /** People I muted or blocked. */
  hiddenByMe?: Id[];
  /** People who blocked me. */
  blockedMe?: Id[];
  /** Follow records among other people: [follower, following]. */
  links?: [Id, Id][];
  /** People who follow the viewer. */
  followers?: Id[];
  banned?: Id[];
}

function world(w: World) {
  const myFollowing = w.following ?? [];
  const links = w.links ?? [];
  vi.spyOn(Post, "find").mockReturnValue(chain(w.posts.map((author) => ({ author }))) as never);
  vi.spyOn(Follow, "find").mockImplementation(((filter: Record<string, unknown>) => {
    const inList = (v: unknown) => ((v as { $in?: Id[] })?.$in ?? []).map(String);
    if (filter.follower === ME && filter.following) {
      const asked = inList(filter.following);
      return chain(
        myFollowing.filter((id) => asked.includes(String(id))).map((id) => ({ following: id })),
      );
    }
    if (filter.follower === ME) return chain(myFollowing.map((id) => ({ following: id })));
    if (filter.following === ME) {
      const asked = inList(filter.follower);
      return chain(
        (w.followers ?? [])
          .filter((id) => asked.includes(String(id)))
          .map((id) => ({ follower: id })),
      );
    }
    const from = inList(filter.follower);
    const to = inList(filter.following);
    return chain(
      links
        .filter(([a, b]) => from.includes(String(a)) && to.includes(String(b)))
        .map(([, b]) => ({ following: b })),
    );
  }) as never);
  vi.spyOn(Block, "find").mockImplementation(((filter: Record<string, unknown>) => {
    if (filter.blocker === ME) return chain((w.hiddenByMe ?? []).map((blocked) => ({ blocked })));
    return chain((w.blockedMe ?? []).map((blocker) => ({ blocker })));
  }) as never);
  vi.spyOn(User, "find").mockImplementation(((filter: { _id: { $in: Id[] } }) => {
    const banned = new Set((w.banned ?? []).map(String));
    return chain(
      filter._id.$in
        .filter((id) => !banned.has(String(id)))
        .map((id) => ({ _id: id, username: `u${String(id).slice(-6)}`, bio: "hi" })),
    );
  }) as never);
}

describe("computeSuggestions", () => {
  it("never suggests myself, people I follow, people I muted or blocked, or who blocked me", async () => {
    const [me, a, b, c, d, ok] = [
      new mongoose.Types.ObjectId(ME),
      oid(),
      oid(),
      oid(),
      oid(),
      oid(),
    ];
    world({
      posts: [me, a, b, c, d, ok],
      following: [a],
      hiddenByMe: [b],
      blockedMe: [c],
      banned: [d],
    });
    const result = await computeSuggestions(ME);
    expect(result.map((p) => p.id)).toEqual([String(ok)]);
  });

  it("lists each person once and gives at most five", async () => {
    const people = Array.from({ length: 8 }, oid);
    world({ posts: [people[0]!, people[0]!, ...people] });
    const result = await computeSuggestions(ME);
    expect(result).toHaveLength(5);
    expect(new Set(result.map((p) => p.id)).size).toBe(5);
  });

  it("puts people followed by more of my follows first, then the most recent poster", async () => {
    const [f1, f2, recent, mutualOne, mutualTwo] = [oid(), oid(), oid(), oid(), oid()];
    world({
      posts: [recent, mutualOne, mutualTwo],
      following: [f1, f2],
      links: [
        [f1, mutualOne],
        [f1, mutualTwo],
        [f2, mutualTwo],
      ],
    });
    const result = await computeSuggestions(ME);
    expect(result.map((p) => [p.id, p.mutualCount])).toEqual([
      [String(mutualTwo), 2],
      [String(mutualOne), 1],
      [String(recent), 0],
    ]);
  });

  it("says when a person already follows me", async () => {
    const x = oid();
    world({ posts: [x], followers: [x] });
    const [person] = await computeSuggestions(ME);
    expect(person).toMatchObject({ followsYou: true, followedByMe: false });
  });

  it("is empty, and skips later lookups, when nobody posted lately", async () => {
    world({ posts: [] });
    expect(await computeSuggestions(ME)).toEqual([]);
    expect(User.find).not.toHaveBeenCalled();
  });

  it("only reads recent posts, newest first, with a limit", async () => {
    world({ posts: [] });
    await computeSuggestions(ME, Date.UTC(2026, 11, 20));
    const [filter] = vi.mocked(Post.find).mock.calls[0]!;
    expect(filter).toEqual({ createdAt: { $gte: new Date(Date.UTC(2026, 11, 6)) } });
  });
});

describe("GET /api/users/suggestions", () => {
  it("needs a signed-in person", async () => {
    expect((await call(app, "get", "/api/users/suggestions")).status).toBe(401);
  });

  it("answers with the items, and answers again from the saved copy", async () => {
    const x = oid();
    await forgetSuggestions(ME);
    world({ posts: [x] });
    const token = signAccessToken(ME);
    const first = await call(app, "get", "/api/users/suggestions", token);
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(1);

    vi.mocked(Post.find).mockClear();
    const second = await call(app, "get", "/api/users/suggestions", token);
    expect(second.body).toEqual(first.body);
    expect(Post.find).not.toHaveBeenCalled();

    await forgetSuggestions(ME);
    await call(app, "get", "/api/users/suggestions", token);
    expect(Post.find).toHaveBeenCalledTimes(1);
    await cache.del(`commune:v1:suggestions:${ME}`);
  });
});
