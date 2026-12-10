import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { Conversation } from "../models/Conversation.js";
import { Post } from "../models/Post.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

const app = createApp();
const ME = "507f1f77bcf86cd799439011";
const token = signAccessToken(ME);

afterEach(() => vi.restoreAllMocks());

/** Makes the public post list fail with `error` when it reads from the database. */
function failPostList(error: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of ["sort", "limit", "populate", "select"]) chain[m] = () => chain;
  chain.lean = () => Promise.reject(error);
  vi.spyOn(Post, "find").mockReturnValue(chain as never);
}

describe("error responses (#440)", () => {
  it("answers an unexpected error with a generic message and a request id, nothing else", async () => {
    const err = new Error("E11000 duplicate key error collection: commune.posts index: _id_");
    failPostList(err);

    const res = await request(app).get("/api/public/posts");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: "Something went wrong",
      code: "INTERNAL",
      requestId: expect.any(String),
    });
    expect(res.body.requestId).not.toBe("");
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/E11000|commune\.posts|at .*\.ts|stack/);
  });

  it("answers a Mongoose CastError with a generic not found", async () => {
    failPostList(
      Object.assign(new Error('Cast to ObjectId failed for value "zzz" (type string)'), {
        name: "CastError",
      }),
    );

    const res = await request(app).get("/api/public/posts");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: "Not found",
      code: "NOT_FOUND",
      requestId: expect.any(String),
    });
  });

  it("includes the request id in every error response", async () => {
    const missingRoute = await request(app).get("/api/no-such-route");
    const unauthenticated = await request(app).get("/api/posts");
    const badJson = await request(app)
      .post("/api/contact")
      .set("Content-Type", "application/json")
      .send("{not json");

    for (const res of [missingRoute, unauthenticated, badJson]) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(typeof res.body.error).toBe("string");
      expect(res.body.requestId).toEqual(expect.any(String));
      expect(res.body.requestId).not.toBe("");
    }
  });

  it("names the invalid field without echoing what was sent", async () => {
    const res = await request(app).get("/api/news?topic=secret-value-42");

    expect(res.status).toBe(400);
    expect(res.body.field).toBe("topic");
    expect(JSON.stringify(res.body)).not.toContain("secret-value-42");
  });

  it("answers a missing and a forbidden conversation the same way", async () => {
    const someoneElses = {
      _id: new mongoose.Types.ObjectId(),
      participants: [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()],
    };
    const findById = vi.spyOn(Conversation, "findById");

    findById.mockReturnValueOnce({ lean: () => Promise.resolve(null) } as never);
    const missing = await call(app, "get", `/api/messages/${someoneElses._id}`, token);
    findById.mockReturnValueOnce({ lean: () => Promise.resolve(someoneElses) } as never);
    const forbidden = await call(app, "get", `/api/messages/${someoneElses._id}`, token);

    expect(missing.status).toBe(404);
    expect(forbidden.status).toBe(missing.status);
    const { requestId: _a, ...missingBody } = missing.body;
    const { requestId: _b, ...forbiddenBody } = forbidden.body;
    expect(forbiddenBody).toEqual(missingBody);
  });
});
