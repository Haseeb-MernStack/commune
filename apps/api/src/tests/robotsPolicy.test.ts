import { readFileSync } from "node:fs";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";

const app = createApp();
const robots = readFileSync(new URL("../../../web/public/robots.txt", import.meta.url), "utf8");

describe("API responses are kept out of search indexes", () => {
  it("sends X-Robots-Tag on data responses", async () => {
    const res = await request(app).get("/api/public/posts");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });

  it("sends it on refused requests too", async () => {
    const res = await request(app).get("/api/posts");
    expect(res.status).toBe(401);
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });
});

describe("robots.txt", () => {
  it.each(["/api/", "/messages", "/admin", "/settings", "/notifications", "/saved"])(
    "keeps crawlers out of %s",
    (path) => {
      expect(robots).toContain(`Disallow: ${path}`);
    },
  );

  it("still allows the public site", () => {
    expect(robots).toMatch(/User-agent: \*\s+Allow: \//);
  });
});
