import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Block } from "../models/Block.js";
import { Post } from "../models/Post.js";
import { clearPublicFeedCache } from "../controllers/publicController.js";
import { clearNewsCache } from "../services/newsService.js";
import { signAccessToken } from "../utils/tokens.js";
import { call, mockUser } from "./helpers.js";

const app = createApp();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A query stand-in: every chained call returns itself and lean() gives `value`. */
function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "populate"]) q[m] = () => q;
  q.lean = () => Promise.resolve(value);
  return q as never;
}

const author = { _id: new mongoose.Types.ObjectId(), username: "sam", avatarUrl: null };
const POST_ID = new mongoose.Types.ObjectId();
const row = (content: string) => ({
  _id: POST_ID,
  content,
  imageUrl: null,
  author,
  likeCount: 2,
  commentCount: 1,
  createdAt: new Date("2026-11-01T10:00:00.000Z"),
});

describe("conditional requests on public lists", () => {
  it.each(["/api/public/posts", "/api/public/posts/trending"])(
    "%s answers 304 with no body while nothing changed",
    async (path) => {
      vi.spyOn(Post, "find").mockReturnValue(chain([row("Hello")]));

      const first = await request(app).get(path);
      expect(first.status).toBe(200);
      const etag = String(first.headers.etag);
      expect(etag).toMatch(/^W\//);
      expect(first.headers["cache-control"]).toMatch(/^public/);
      expect(first.headers.vary).toMatch(/Authorization/);

      const again = await request(app).get(path).set("If-None-Match", etag);
      expect(again.status).toBe(304);
      expect(again.text).toBe("");
    },
  );

  it("sends the new body with a new ETag once the list changes", async () => {
    vi.spyOn(Post, "find").mockReturnValueOnce(chain([row("Hello")]));
    const first = await request(app).get("/api/public/posts");

    await clearPublicFeedCache();
    vi.spyOn(Post, "find").mockReturnValueOnce(chain([row("Hello, edited")]));
    const changed = await request(app)
      .get("/api/public/posts")
      .set("If-None-Match", String(first.headers.etag));

    expect(changed.status).toBe(200);
    expect(changed.headers.etag).not.toBe(first.headers.etag);
    expect(changed.body.items[0].content).toBe("Hello, edited");
  });

  it("answers an unchanged news list with 304", async () => {
    clearNewsCache();
    const rss = `<?xml version="1.0"?><rss><channel><item><title>Story</title><link>https://example.com/a</link><pubDate>Mon, 26 Oct 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(rss, { status: 200 })),
    );

    const first = await request(app).get("/api/news");
    expect(first.status).toBe(200);
    expect(first.headers.vary).toMatch(/Authorization/);

    const again = await request(app)
      .get("/api/news")
      .set("If-None-Match", String(first.headers.etag));
    expect(again.status).toBe(304);
  });
});

describe("private responses are never cached publicly", () => {
  it("keeps a signed-in list private, with no public cache headers", async () => {
    mockUser({ role: "user", banned: false });
    vi.spyOn(Block, "find").mockReturnValue(chain([]));
    const token = signAccessToken("507f1f77bcf86cd799439011");

    const res = await call(app, "get", "/api/users/me/blocks", token);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["cache-control"]).not.toMatch(/public/);
  });

  it("keeps a refused request uncacheable too", async () => {
    const res = await request(app).get("/api/posts");
    expect(res.status).toBe(401);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
