import { describe, expect, it } from "vitest";
import { fontPreloadTags } from "./fontPreload";

const files = [
  "assets/index-abc123.js",
  "assets/bricolage-grotesque-latin-ext-wght-normal-Qw1.woff2",
  "assets/bricolage-grotesque-vietnamese-wght-normal-Er2.woff2",
  "assets/bricolage-grotesque-latin-wght-normal-Zx9_-a.woff2",
];

describe("fontPreloadTags", () => {
  it("preloads only the Latin file of the heading font", () => {
    const tags = fontPreloadTags(files);
    expect(tags).toHaveLength(1);
    expect(tags[0]?.attrs).toEqual({
      rel: "preload",
      as: "font",
      type: "font/woff2",
      crossorigin: "",
      href: "/assets/bricolage-grotesque-latin-wght-normal-Zx9_-a.woff2",
    });
  });

  it("adds nothing when the build has no such file", () => {
    expect(fontPreloadTags(["assets/index-abc123.js"])).toEqual([]);
    expect(fontPreloadTags(files.filter((f) => f.includes("-ext-")))).toEqual([]);
  });

  it("respects a base path", () => {
    expect(fontPreloadTags(files, "/app/")[0]?.attrs?.href).toMatch(/^\/app\/assets\//);
  });
});
