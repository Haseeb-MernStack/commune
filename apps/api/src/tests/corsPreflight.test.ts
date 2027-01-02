import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";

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
    expect(exec).not.toHaveBeenCalled();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it("is answered before the rate limiters", async () => {
    // The limiters skip every request in tests, so let them run for this one.
    const nodeEnv = env.NODE_ENV;
    env.NODE_ENV = "development";
    try {
      // Control: a normal request goes through the global limiter and carries its headers.
      const normal = await request(app).get("/api/no-such-route").set("Origin", ORIGIN);
      expect(normal.headers["ratelimit-policy"]).toBeDefined();

      const preflight = await request(app)
        .options("/api/users/me")
        .set("Origin", ORIGIN)
        .set("Access-Control-Request-Method", "PATCH");
      expect(preflight.status).toBe(204);
      expect(preflight.headers["ratelimit-policy"]).toBeUndefined();
    } finally {
      env.NODE_ENV = nodeEnv;
    }
  });
});
