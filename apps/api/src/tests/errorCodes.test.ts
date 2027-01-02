import request from "supertest";
import { describe, expect, it } from "vitest";
import { API_ERROR_CODES } from "@commune/shared";
import { createApp } from "../app.js";
import { QuotaError } from "../services/quota.js";
import {
  AppError,
  badRequest,
  codeForStatus,
  conflict,
  forbidden,
  notFound,
  unauthorized,
} from "../utils/errors.js";

const app = createApp();

describe("stable error codes (#421)", () => {
  it("gives every helper a default code and keeps its message", () => {
    expect(badRequest()).toMatchObject({
      status: 400,
      code: "BAD_REQUEST",
      message: "Bad request",
    });
    expect(unauthorized()).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect(forbidden()).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(notFound("Post not found")).toMatchObject({
      status: 404,
      code: "NOT_FOUND",
      message: "Post not found",
    });
    expect(conflict()).toMatchObject({ status: 409, code: "CONFLICT" });
  });

  it("lets a helper name a more specific code", () => {
    expect(conflict("Email or username is already taken", "EMAIL_TAKEN").code).toBe("EMAIL_TAKEN");
    expect(new QuotaError("Too many uploads").code).toBe("QUOTA_EXCEEDED");
  });

  it("maps every status to a code that is in the shared list", () => {
    for (const status of [400, 401, 403, 404, 409, 413, 418, 429, 500, 502, 503, 504]) {
      expect(API_ERROR_CODES).toContain(codeForStatus(status));
    }
    expect(new AppError(503, "busy").code).toBe("SERVICE_UNAVAILABLE");
  });

  it("puts a code in every error response, next to the unchanged message", async () => {
    const missingRoute = await request(app).get("/api/no-such-route");
    expect(missingRoute.body).toMatchObject({ code: "NOT_FOUND" });

    const unauthenticated = await request(app).get("/api/posts");
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.code).toBe("UNAUTHORIZED");

    const badJson = await request(app)
      .post("/api/contact")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(badJson.body).toMatchObject({ error: "Invalid JSON", code: "INVALID_JSON" });

    const invalid = await request(app).get("/api/news?topic=gossip");
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ code: "VALIDATION_FAILED", field: "topic" });
  });
});
