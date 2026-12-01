import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { errorHandler } from "../middleware/error.js";

const app = createApp();

function setReadyState(value: number): void {
  Object.defineProperty(mongoose.connection, "readyState", {
    configurable: true,
    get: () => value,
  });
}

describe("dbAvailable middleware", () => {
  it("answers 503 with Retry-After when the database is down", async () => {
    setReadyState(0);
    const started = Date.now();
    const res = await request(app).get("/api/posts");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("5");
    expect(res.body.code).toBe("DATABASE_UNAVAILABLE");
    expect(res.body.error).toBe(
      "Database unavailable. Try again in a moment.",
    );
  });

  it("still answers health when the database is down", async () => {
    setReadyState(0);
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("still answers readiness, reporting the database as down", async () => {
    setReadyState(0);
    const res = await request(app).get("/api/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.database).toBe("down");
  });

  it("lets requests through when the database is connected", async () => {
    setReadyState(1);
    const res = await request(app).get("/api/posts");
    expect(res.status).toBe(401);
  });
});

describe("errorHandler database errors", () => {
  it("maps MongooseServerSelectionError to 503 with Retry-After", () => {
    const err = Object.assign(new Error("Server selection timed out"), {
      name: "MongooseServerSelectionError",
    });
    const req = { id: "test-request-id", log: { error: vi.fn() } };
    const res = {
      status: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    errorHandler(err, req as never, res as never, vi.fn());
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.set).toHaveBeenCalledWith("Retry-After", "5");
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "DATABASE_UNAVAILABLE" }),
    );
  });

  it("maps MongoNetworkError to 503 with Retry-After", () => {
    const err = Object.assign(new Error("connection refused"), {
      name: "MongoNetworkError",
    });
    const req = { id: "test-request-id", log: { error: vi.fn() } };
    const res = {
      status: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    errorHandler(err, req as never, res as never, vi.fn());
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.set).toHaveBeenCalledWith("Retry-After", "5");
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "DATABASE_UNAVAILABLE" }),
    );
  });
});
