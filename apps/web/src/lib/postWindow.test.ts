import { describe, expect, it } from "vitest";
import type { Page, PostDTO } from "@commune/shared";
import { FIRST_PAGE_SIZE } from "./pageSize";
import { MAX_PAGES, plainPageQuery, postPageQuery, postWindow } from "./postWindow";

const page = (over: Partial<Page<PostDTO>>): Page<PostDTO> => ({
  items: [],
  nextCursor: null,
  ...over,
});

describe("postWindow", () => {
  it("keeps at most ten pages", () => {
    expect(postWindow.maxPages).toBe(MAX_PAGES);
    expect(MAX_PAGES).toBe(10);
  });

  it("goes older with the next cursor and newer with the previous cursor", () => {
    expect(postWindow.getNextPageParam(page({ nextCursor: "old" }))).toEqual({ cursor: "old" });
    expect(postWindow.getNextPageParam(page({}))).toBeUndefined();
    expect(postWindow.getPreviousPageParam(page({ previousCursor: "new" }))).toEqual({
      after: "new",
    });
    expect(postWindow.getPreviousPageParam(page({ previousCursor: null }))).toBeUndefined();
    expect(postWindow.getPreviousPageParam(page({}))).toBeUndefined();
  });

  it("asks for a small first page, then the server's size", () => {
    expect(postPageQuery({})).toEqual({ limit: String(FIRST_PAGE_SIZE) });
    expect(postPageQuery({ cursor: "c" })).toEqual({ cursor: "c" });
    expect(postPageQuery({ after: "a" })).toEqual({ after: "a" });
    expect(plainPageQuery({})).toEqual({ cursor: undefined });
    expect(plainPageQuery({ after: "a" })).toEqual({ after: "a" });
  });
});
