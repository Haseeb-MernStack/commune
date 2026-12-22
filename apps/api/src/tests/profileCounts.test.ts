import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Follow } from "../models/Follow.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { up as backfill } from "../migrations/0003-backfill-profile-counts.js";
import type { Db } from "../migrations/runner.js";
import { removePost, removePosts } from "../services/moderationService.js";
import { adjustment, bumpCount, bumpCounts } from "../services/profileCounts.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

vi.mock("../services/notificationService.js", async (orig) => ({
  ...(await orig<typeof import("../services/notificationService.js")>()),
  notify: vi.fn().mockResolvedValue(undefined),
}));

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = "507f1f77bcf86cd799439011";
const OTHER = oid();
const token = signAccessToken(ME);

afterEach(() => vi.restoreAllMocks());

function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  q.then = (ok: (v: unknown) => unknown) => Promise.resolve(value).then(ok);
  return q as never;
}
const lookUp = (extra: Record<string, unknown> = {}) =>
  vi.spyOn(User, "findOne").mockReturnValue({
    collation: () => chain({ _id: OTHER, username: "sam", banned: false, ...extra }),
  } as never);

/** The counter updates sent to the database, as [filter id, field, delta]. */
function changes(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.map((c) => {
    const filter = c[0] as { _id: unknown };
    const set = (
      c[1] as [{ $set: Record<string, { $max: [number, { $add: [unknown, number] }] }> }]
    )[0].$set;
    const [field, expr] = Object.entries(set)[0]!;
    const id = (filter._id as { $in?: unknown[] }).$in ?? filter._id;
    return [Array.isArray(id) ? id.map(String) : String(id), field, expr.$max[1].$add[1]];
  });
}

describe("counter updates", () => {
  it("add or subtract and never go below zero", () => {
    expect(adjustment("postCount", -2)).toEqual([
      { $set: { postCount: { $max: [0, { $add: [{ $ifNull: ["$postCount", 0] }, -2] }] } } },
    ]);
  });

  it("do nothing for a change of zero or no users", async () => {
    const one = vi.spyOn(User, "updateOne");
    const many = vi.spyOn(User, "updateMany");
    await bumpCount(OTHER, "postCount", 0);
    await bumpCounts([], "followerCount", -1);
    expect(one).not.toHaveBeenCalled();
    expect(many).not.toHaveBeenCalled();
  });
});

describe("GET /api/users/:username", () => {
  it("reads the stored counters and counts nothing", async () => {
    lookUp({ followerCount: 12, followingCount: 3, postCount: 40 });
    vi.spyOn(Follow, "exists").mockResolvedValue(null as never);
    const follows = vi.spyOn(Follow, "countDocuments");
    const posts = vi.spyOn(Post, "countDocuments");

    const res = await call(app, "get", "/api/users/sam", token);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ followerCount: 12, followingCount: 3, postCount: 40 });
    expect(follows).not.toHaveBeenCalled();
    expect(posts).not.toHaveBeenCalled();
  });

  it("shows zero for an account that has no counters yet", async () => {
    lookUp();
    vi.spyOn(Follow, "exists").mockResolvedValue(null as never);
    const res = await call(app, "get", "/api/users/sam", token);
    expect(res.body).toMatchObject({ followerCount: 0, followingCount: 0, postCount: 0 });
  });
});

describe("POST /api/users/:username/follow", () => {
  it("a new follow adds one follower and one following", async () => {
    lookUp({ followerCount: 4 });
    vi.spyOn(Follow, "findOneAndDelete").mockResolvedValue(null as never);
    vi.spyOn(Follow, "create").mockResolvedValue({} as never);
    vi.spyOn(Follow, "exists").mockResolvedValue({ _id: oid() } as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    const res = await call(app, "post", "/api/users/sam/follow", token);

    expect(res.status).toBe(200);
    expect(changes(update)).toEqual(
      expect.arrayContaining([
        [String(OTHER), "followerCount", 1],
        [ME, "followingCount", 1],
      ]),
    );
    expect(res.body.followerCount).toBe(5);
  });

  it("an unfollow removes them", async () => {
    lookUp({ followerCount: 4 });
    vi.spyOn(Follow, "findOneAndDelete").mockResolvedValue({ _id: oid() } as never);
    vi.spyOn(Follow, "exists").mockResolvedValue(null as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    const res = await call(app, "post", "/api/users/sam/follow", token);

    expect(changes(update)).toEqual(
      expect.arrayContaining([
        [String(OTHER), "followerCount", -1],
        [ME, "followingCount", -1],
      ]),
    );
    expect(res.body.followerCount).toBe(3);
  });

  it("changes nothing when a concurrent request already created the follow", async () => {
    lookUp();
    vi.spyOn(Follow, "findOneAndDelete").mockResolvedValue(null as never);
    vi.spyOn(Follow, "create").mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));
    vi.spyOn(Follow, "exists").mockResolvedValue(null as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    expect((await call(app, "post", "/api/users/sam/follow", token)).status).toBe(200);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("PUT /api/users/:username/block", () => {
  it("fixes the counters only for follows that existed", async () => {
    lookUp();
    vi.spyOn(Block, "updateOne").mockResolvedValue({} as never);
    // I followed them; they did not follow me.
    vi.spyOn(Follow, "deleteMany").mockImplementation(((f: { follower: unknown }) =>
      Promise.resolve({ deletedCount: String(f.follower) === ME ? 1 : 0 })) as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    const res = await call(app, "put", "/api/users/sam/block", token).send({ kind: "block" });

    expect(res.status).toBe(204);
    expect(changes(update)).toEqual(
      expect.arrayContaining([
        [String(OTHER), "followerCount", -1],
        [ME, "followingCount", -1],
      ]),
    );
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe("removing posts", () => {
  it("removePosts lowers each author's count by how many of theirs went", async () => {
    const [a, b] = [oid(), oid()];
    const posts = [
      { _id: oid(), author: a, imageUrl: null },
      { _id: oid(), author: a, imageUrl: null },
      { _id: oid(), author: b, imageUrl: null },
    ];
    vi.spyOn(Post, "find").mockReturnValue(chain(posts));
    vi.spyOn(Post, "deleteMany").mockResolvedValue({} as never);
    for (const m of ["Comment", "Like", "Bookmark", "Notification", "PostView", "Report"]) {
      const mod = (await import(`../models/${m}.js`)) as Record<string, unknown>;
      const model = mod[m] as { deleteMany: never; updateMany: never };
      if (m === "Report") vi.spyOn(model, "updateMany").mockResolvedValue({} as never);
      else vi.spyOn(model, "deleteMany").mockResolvedValue({} as never);
    }
    vi.spyOn(Post, "distinct").mockResolvedValue([] as never);
    vi.spyOn(User, "distinct").mockResolvedValue([] as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    await removePosts(posts.map((p) => p._id));

    expect(changes(update)).toEqual(
      expect.arrayContaining([
        [String(a), "postCount", -2],
        [String(b), "postCount", -1],
      ]),
    );
  });

  it("removePost lowers the author's count by one", async () => {
    const author = oid();
    vi.spyOn(Post, "findById").mockReturnValue(
      chain({ imageUrl: null, author, deleteOne: vi.fn().mockResolvedValue({}) }),
    );
    for (const m of ["Comment", "Like", "Bookmark", "Notification", "PostView", "Report"]) {
      const mod = (await import(`../models/${m}.js`)) as Record<string, unknown>;
      const model = mod[m] as { deleteMany: never; updateMany: never };
      if (m === "Report") vi.spyOn(model, "updateMany").mockResolvedValue({} as never);
      else vi.spyOn(model, "deleteMany").mockResolvedValue({} as never);
    }
    vi.spyOn(Post, "distinct").mockResolvedValue([] as never);
    vi.spyOn(User, "distinct").mockResolvedValue([] as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    await removePost(oid().toString());

    expect(changes(update)).toEqual([[String(author), "postCount", -1]]);
  });
});

describe("creating a post", () => {
  it("adds one to the author's count", async () => {
    const id = oid();
    vi.spyOn(Post, "create").mockResolvedValue({ _id: id } as never);
    vi.spyOn(Post, "aggregate").mockResolvedValue([] as never);
    vi.spyOn(Post, "findById").mockReturnValue(
      chain({
        _id: id,
        author: { _id: ME, username: "me", createdAt: new Date() },
        content: "hello",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    );
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    await call(app, "post", "/api/posts", token).send({ content: "hello" });

    expect(changes(update)).toEqual(expect.arrayContaining([[ME, "postCount", 1]]));
  });
});

/** Just enough of a database for the backfill: users, follows and posts in memory. */
function fakeDb(data: {
  users: { _id: mongoose.Types.ObjectId }[];
  follows: object[];
  posts: object[];
}) {
  const written = new Map<string, Record<string, number>>();
  const rows: Record<string, object[]> = data;
  const db = {
    collection: (name: string) => ({
      find: () => ({
        async *[Symbol.asyncIterator]() {
          for (const r of rows[name] ?? []) yield r;
        },
      }),
      aggregate: (stages: [{ $match: Record<string, { $in: unknown[] }> }]) => ({
        toArray: async () => {
          const field = Object.keys(stages[0].$match)[0]!;
          const wanted = new Set(stages[0].$match[field]!.$in.map(String));
          const tally = new Map<string, { _id: unknown; n: number }>();
          for (const r of (rows[name] ?? []) as Record<string, unknown>[]) {
            const key = String(r[field]);
            if (!wanted.has(key)) continue;
            const t = tally.get(key) ?? { _id: r[field], n: 0 };
            t.n += 1;
            tally.set(key, t);
          }
          return [...tally.values()];
        },
      }),
      bulkWrite: async (
        ops: {
          updateOne: { filter: { _id: unknown }; update: { $set: Record<string, number> } };
        }[],
      ) => {
        for (const { updateOne } of ops) {
          written.set(String(updateOne.filter._id), updateOne.update.$set);
        }
      },
    }),
  };
  return { db: db as unknown as Db, written };
}

describe("backfill migration", () => {
  const [a, b, c] = [oid(), oid(), oid()];
  const data = () => ({
    users: [{ _id: a }, { _id: b }, { _id: c }],
    follows: [
      { follower: a, following: b },
      { follower: c, following: b },
      { follower: b, following: a },
    ],
    posts: [{ author: a }, { author: a }, { author: c }],
  });

  it("counts followers, following and posts, with zero for nothing", async () => {
    const { db, written } = fakeDb(data());
    await backfill(db);
    expect(written.get(String(a))).toEqual({ followerCount: 1, followingCount: 1, postCount: 2 });
    expect(written.get(String(b))).toEqual({ followerCount: 2, followingCount: 1, postCount: 0 });
    expect(written.get(String(c))).toEqual({ followerCount: 0, followingCount: 1, postCount: 1 });
  });

  it("gives the same numbers when run twice", async () => {
    const first = fakeDb(data());
    await backfill(first.db);
    await backfill(first.db);
    const once = fakeDb(data());
    await backfill(once.db);
    expect([...first.written]).toEqual([...once.written]);
  });
});
