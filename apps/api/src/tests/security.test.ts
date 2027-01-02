import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { refusedByFetchMetadata } from "../middleware/security.js";
import { verifyAccessToken } from "../utils/tokens.js";

const app = createApp();

describe("API responses", () => {
  it("are marked uncacheable", async () => {
    const res = await request(app).get("/api/posts");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("send hardening headers and hide the framework", async () => {
    const res = await request(app).get("/api/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["strict-transport-security"]).toBeTruthy();
  });

  it("reject oversized bodies cleanly", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "a@b.co", password: "x".repeat(40_000) });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe("Request is too large");
  });
});

describe("access tokens", () => {
  it("refuse a token signed with another algorithm", () => {
    const forged = jwt.sign({ sub: "u1" }, "test-secret-test-secret-test-secret-123", {
      algorithm: "HS512",
    });
    expect(() => verifyAccessToken(forged)).toThrow();
  });

  it("refuse an unsigned token", () => {
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ sub: "u1" })).toString("base64url");
    expect(() => verifyAccessToken(`${header}.${body}.`)).toThrow();
  });
});

describe("input handling", () => {
  it("rejects operator objects where a string is expected", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: { $ne: "" }, password: { $ne: "" } });
    expect(res.status).toBe(400);
  });
});

describe("Fetch Metadata checks on writes", () => {
  const cases: Array<[string, string | undefined, string, boolean, string]> = [
    ["POST", "cross-site", "/posts", true, "a cross-site write is refused"],
    ["DELETE", "cross-site", "/posts/1", true, "a cross-site delete is refused"],
    ["PATCH", "CROSS-SITE", "/users/me", true, "the value is not case sensitive"],
    ["POST", "same-origin", "/posts", false, "a same-origin write passes"],
    ["POST", "same-site", "/posts", false, "a same-site write passes"],
    ["POST", "none", "/posts", true, "a write cannot be a user-initiated navigation"],
    [
      "POST",
      undefined,
      "/posts",
      false,
      "no header (curl, older browsers) is left to the Origin rules",
    ],
    ["POST", "something-new", "/posts", false, "an unknown value is left to the Origin rules"],
    ["GET", "cross-site", "/posts", false, "a cross-site read is not this layer's concern"],
    ["HEAD", "cross-site", "/posts", false, "a cross-site HEAD is not this layer's concern"],
    ["OPTIONS", "cross-site", "/posts", false, "a preflight must reach the CORS layer"],
    ["GET", "none", "/posts", false, "opening an address in the browser is fine"],
    ["POST", "cross-site", "/csp-report", false, "browsers send CSP reports themselves"],
  ];

  it.each(cases)(
    "%s with Sec-Fetch-Site %s on %s: refused=%s (%s)",
    (method, site, path, refused) => {
      expect(refusedByFetchMetadata(method, site, path)).toBe(refused);
    },
  );

  it("refuses a cross-site write at the API with the usual error body", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Sec-Fetch-Site", "cross-site")
      .send({ email: "a@b.co", password: "x" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("FORBIDDEN");
  });

  it("lets the same writes through when the browser says same-origin", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Sec-Fetch-Site", "same-origin")
      .send({ email: { $ne: "" }, password: { $ne: "" } });
    expect(res.status).toBe(400);
  });

  it("does not refuse the CSP report endpoint", async () => {
    const res = await request(app)
      .post("/api/csp-report")
      .set("Sec-Fetch-Site", "cross-site")
      .set("Content-Type", "application/csp-report")
      .send({ "csp-report": {} });
    expect(res.status).not.toBe(403);
  });
});
