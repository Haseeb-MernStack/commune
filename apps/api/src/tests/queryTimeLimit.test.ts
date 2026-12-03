import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import {
  DEFAULT_QUERY_MAX_TIME_MS,
  applyAggregateTimeLimit,
  applyQueryTimeLimit,
  isQueryTimeout,
  queryTimeLimit,
  queryTimeoutError,
} from "../config/queryTimeLimit.js";
import { Post } from "../models/Post.js";

const app = createApp();

afterEach(() => {
  delete process.env.DB_QUERY_MAX_TIME_MS;
  vi.restoreAllMocks();
});

describe("query time limit (#413)", () => {
  it("is applied to every model", () => {
    const names = mongoose.modelNames();
    expect(names.length).toBeGreaterThan(5);
    for (const name of names) {
      // `plugins` lists the plugins applied to a schema; it is not in Mongoose's public types.
      const { plugins } = mongoose.model(name).schema as unknown as { plugins: { fn: unknown }[] };
      expect(
        plugins.some((p) => p.fn === queryTimeLimit),
        name,
      ).toBe(true);
    }
  });

  it("sets the default limit on a query and an aggregation", () => {
    const query = Post.find({});
    applyQueryTimeLimit(query as never);
    expect(query.getOptions().maxTimeMS).toBe(DEFAULT_QUERY_MAX_TIME_MS);

    const aggregate = Post.aggregate([]);
    applyAggregateTimeLimit(aggregate as never);
    expect(aggregate.options.maxTimeMS).toBe(DEFAULT_QUERY_MAX_TIME_MS);
  });

  it("reads the limit from DB_QUERY_MAX_TIME_MS", () => {
    process.env.DB_QUERY_MAX_TIME_MS = "1200";
    const query = Post.find({});
    applyQueryTimeLimit(query as never);
    expect(query.getOptions().maxTimeMS).toBe(1200);
  });

  it("keeps a limit a query already set, for known heavy operations", () => {
    const query = Post.find({}).maxTimeMS(30_000);
    applyQueryTimeLimit(query as never);
    expect(query.getOptions().maxTimeMS).toBe(30_000);
  });

  it("recognises the server's time-limit error", () => {
    expect(isQueryTimeout({ code: 50, codeName: "MaxTimeMSExpired" })).toBe(true);
    expect(isQueryTimeout({ code: 11000 })).toBe(false);
    expect(isQueryTimeout(null)).toBe(false);
  });

  it("answers 503 with a short message and no internal details", async () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["sort", "limit", "populate", "select"]) chain[m] = () => chain;
    chain.lean = () => Promise.reject(queryTimeoutError("posts", "find"));
    vi.spyOn(Post, "find").mockReturnValue(chain as never);

    const res = await request(app).get("/api/public/posts");

    expect(res.status).toBe(503);
    expect(res.body.error).toBe("The service is busy right now, try again in a moment.");
    expect(JSON.stringify(res.body)).not.toMatch(/posts|find|MaxTimeMS/);
  });
});
