import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";

const app = createApp();
const ORIGIN = "http://localhost:5173";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CORS preflight", () => {
  it("lets the browser cache the answer for 10 minutes", async () => {
    const res = await request(app)
      .options("/api/posts")
      .set("Origin", ORIGIN)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["access-control-max-age"]).toBe("600");
  });

  it("is answered before the routes, without touching the database", async () => {
    const exec = vi.spyOn(mongoose.Query.prototype, "exec");
    const aggregate = vi.spyOn(mongoose.Aggregate.prototype, "exec");

    const res = await request(app)
      .options("/api/users/me")
      .set("Origin", ORIGIN)
      .set("Access-Control-Request-Method", "PATCH")
      .set("Access-Control-Request-Headers", "authorization, content-type");

    expect(res.status).toBe(204);
    expect(res.headers["access-control-max-age"]).toBe("600");
    expect(res.headers["ratelimit-policy"]).toBeUndefined();
    expect(exec).not.toHaveBeenCalled();
    expect(aggregate).not.toHaveBeenCalled();
  });
});
