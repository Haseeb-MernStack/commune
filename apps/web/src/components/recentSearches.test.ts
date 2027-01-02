import { afterEach, describe, expect, it } from "vitest";
import {
  clearRecentSearches,
  loadRecentSearches,
  recordRecentSearch,
  removeRecentSearch,
} from "./SearchBox";

afterEach(() => window.localStorage.clear());

describe("recent searches", () => {
  it("keeps the newest first, merges duplicates and keeps five", () => {
    for (const q of ["aa", "bb", "cc", "dd", "ee", "ff", "cc"]) recordRecentSearch(q, "u1");
    expect(loadRecentSearches("u1")).toEqual(["cc", "ff", "ee", "dd", "bb"]);
  });

  it("keeps a separate list for each account on the same browser", () => {
    recordRecentSearch("private topic", "u1");
    expect(loadRecentSearches("u2")).toEqual([]);
    recordRecentSearch("other", "u2");
    expect(loadRecentSearches("u1")).toEqual(["private topic"]);
  });

  it("stores nothing for a visitor who is not signed in", () => {
    recordRecentSearch("secret", undefined);
    expect(window.localStorage.length).toBe(0);
  });

  it("removes one search or all of them for the account only", () => {
    recordRecentSearch("aa", "u1");
    recordRecentSearch("bb", "u1");
    recordRecentSearch("zz", "u2");
    removeRecentSearch("aa", "u1");
    expect(loadRecentSearches("u1")).toEqual(["bb"]);
    clearRecentSearches("u1");
    expect(loadRecentSearches("u1")).toEqual([]);
    expect(loadRecentSearches("u2")).toEqual(["zz"]);
  });

  it("ignores damaged stored data", () => {
    window.localStorage.setItem("commune:recent-searches:u1", "{not json");
    expect(loadRecentSearches("u1")).toEqual([]);
  });
});
