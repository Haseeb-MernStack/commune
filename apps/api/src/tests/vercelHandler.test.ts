import http from "node:http";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import * as db from "../config/db.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { ErrorEvent } from "../models/ErrorEvent.js";
import handler from "../vercelHandler.js";

const server = http.createServer((req, res) => void handler(req, res));

let connect: MockInstance<typeof db.connectDb>;

beforeEach(() => {
  connect = vi.spyOn(db, "connectDb");
  vi.spyOn(logger, "error").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});

afterEach(() => {
  env.NODE_ENV = "test";
  vi.restoreAllMocks();
});

/** Sends the request and says whether it was answered within a short time. */
async function answersSoon(path: string): Promise<boolean> {
  const answered = request(server)
    .get(path)
    .then(() => true);
  const tooLate = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 200));
  return Promise.race([answered, tooLate]);
}

describe("Vercel handler while the database is still connecting", () => {
  let failConnection: (err: Error) => void;

  beforeEach(() => {
    const pending = new Promise<void>((_resolve, reject) => {
      failConnection = reject;
    });
    connect.mockReturnValue(pending);
  });

  afterEach(async () => {
    // The handler keeps a pending connection between requests but forgets a failed one.
    failConnection(new Error("test over"));
    await new Promise((resolve) => setImmediate(resolve));
  });

  it("answers the health check and starts the connection in the background", async () => {
    const res = await request(server).get("/api/health?from=test");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(connect).toHaveBeenCalledOnce();
  });

  it("answers a policy report without waiting for it to be stored", async () => {
    env.NODE_ENV = "production"; // reports are not stored in the test environment
    const store = vi
      .spyOn(ErrorEvent, "findOneAndUpdate")
      .mockReturnValue({ lean: () => new Promise(() => {}) } as never);
    const res = await request(server)
      .post("/api/csp-report")
      .set("Content-Type", "application/csp-report")
      .send(JSON.stringify({ "csp-report": { "effective-directive": "img-src" } }));
    expect(res.status).toBe(204);
    expect(store).toHaveBeenCalledOnce();
  });

  it.each(["/api/posts", "/api/health/ready"])("keeps %s waiting", async (path) => {
    expect(await answersSoon(path)).toBe(false);
  });
});

describe("Vercel handler when the database connection fails", () => {
  it("answers 503 and tries again on the next request", async () => {
    connect.mockRejectedValue(new Error("database is down"));

    const first = await request(server).get("/api/posts");
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: "Service temporarily unavailable" });
    expect(connect).toHaveBeenCalledTimes(1);

    const second = await request(server).get("/api/posts");
    expect(second.status).toBe(503);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("still answers the health check, and retries for the request after it", async () => {
    connect.mockRejectedValueOnce(new Error("database is down"));
    expect((await request(server).get("/api/health")).status).toBe(200);

    // Last on purpose: a successful connection is kept for the life of the module.
    connect.mockResolvedValueOnce(undefined);
    const next = await request(server).get("/api/posts");
    expect(next.status).toBe(401); // reached Express, which asks for a login
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
