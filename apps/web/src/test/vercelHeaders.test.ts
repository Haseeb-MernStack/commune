import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface HeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

interface VercelConfig {
  headers?: HeaderRule[];
}

function loadVercelConfig(): VercelConfig {
  const raw = readFileSync(resolve(__dirname, "../../vercel.json"), "utf8");
  return JSON.parse(raw) as VercelConfig;
}

function findHeader(config: VercelConfig, source: string, key: string): string | undefined {
  const rule = (config.headers ?? []).find((entry) => entry.source === source);
  return rule?.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;
}

describe("apps/web/vercel.json cache headers", () => {
  it("revalidates HTML, service worker, and manifest files", () => {
    const config = loadVercelConfig();
    for (const source of [
      "/index.html",
      "/sw.js",
      "/manifest.webmanifest",
      "/offline.html",
      "/ai-blocked.html",
    ]) {
      const cacheControl = findHeader(config, source, "Cache-Control");
      expect(cacheControl, `${source} Cache-Control`).toBe("public, max-age=0, must-revalidate");
    }
  });

  it("caches hashed /assets immutably for one year and /sounds for one week", () => {
    const config = loadVercelConfig();
    expect(findHeader(config, "/assets/(.*)", "Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(findHeader(config, "/sounds/(.*)", "Cache-Control")).toBe("public, max-age=604800");
  });

  it("does not set a blanket Cache-Control header on /(.*)", () => {
    const config = loadVercelConfig();
    expect(findHeader(config, "/(.*)", "Cache-Control")).toBeUndefined();
  });
});
