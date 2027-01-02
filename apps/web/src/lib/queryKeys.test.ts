import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { queryKeys } from "./queryKeys";

describe("query keys", () => {
  it("keep the shapes the hooks have always used", () => {
    expect(queryKeys.feed.all).toEqual(["feed"]);
    expect(queryKeys.feed.list("all")).toEqual(["feed", "all"]);
    expect(queryKeys.feed.list("following")).toEqual(["feed", "following"]);
    expect(queryKeys.feed.saved()).toEqual(["feed", "saved"]);
    expect(queryKeys.feed.community("books")).toEqual(["feed", "community", "books"]);
    expect(queryKeys.feed.user("Alice")).toEqual(["feed", "user", "alice"]);
    expect(queryKeys.post.detail("p1")).toEqual(["post", "p1"]);
    expect(queryKeys.comments.list("p1")).toEqual(["comments", "p1"]);
    expect(queryKeys.profile.detail("Alice")).toEqual(["profile", "alice"]);
    expect(queryKeys.thread.detail("c1")).toEqual(["thread", "c1"]);
    expect(queryKeys.search.users("al")).toEqual(["search", "users", "al"]);
  });

  it("make a short key reach every longer key under it, and nothing else", () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.feed.list("all"), 1);
    qc.setQueryData(queryKeys.feed.community("books"), 2);
    qc.setQueryData(queryKeys.post.detail("p1"), 3);
    const seen = (key: readonly unknown[]) =>
      qc
        .getQueryCache()
        .findAll({ queryKey: key })
        .map((q) => q.queryKey);
    expect(seen(queryKeys.feed.all)).toHaveLength(2);
    expect(seen(queryKeys.feed.community("books"))).toHaveLength(1);
    expect(seen(queryKeys.post.all)).toHaveLength(1);
    expect(seen(queryKeys.comments.all)).toHaveLength(0);
  });

  it("are all different from each other at the first level", () => {
    const roots = [
      queryKeys.feed.all,
      queryKeys.post.all,
      queryKeys.comments.all,
      queryKeys.profile.all,
      queryKeys.follows.all,
      queryKeys.thread.all,
      queryKeys.communities.all,
    ].map((k) => k[0]);
    expect(new Set(roots).size).toBe(roots.length);
  });
});
