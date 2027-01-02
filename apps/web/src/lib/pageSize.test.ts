import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { withQuery } from "./api";
import { FIRST_PAGE_SIZE, pageParams } from "./pageSize";

describe("pageParams", () => {
  it("asks for a small first page and leaves the limit to the server afterwards", () => {
    expect(pageParams(undefined)).toEqual({ limit: String(FIRST_PAGE_SIZE) });
    expect(pageParams("abc")).toEqual({ cursor: "abc" });
  });

  it("builds the same URL that index.html requests early", () => {
    const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
    const url = withQuery("/public/posts", pageParams(undefined));
    expect(html).toContain(`"/api${url}"`);
    expect(html).toContain(`start("${url}"`);
  });
});
