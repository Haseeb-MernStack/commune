import { QueryClient } from "@tanstack/react-query";
import type { PostDTO } from "@commune/shared";
import { describe, expect, it } from "vitest";
import { rollbackPost, snapshotPost, updatePostEverywhere, type FeedData } from "./cache";
import { queryKeys } from "./queryKeys";

const post = (id: string, likeCount = 0) => ({ id, likeCount }) as PostDTO;
const feed = (...posts: PostDTO[]): FeedData => ({
  pageParams: [undefined],
  pages: [{ items: posts, nextCursor: null }],
});

function setup() {
  const qc = new QueryClient();
  qc.setQueryData(queryKeys.feed.list("all"), feed(post("a"), post("b")));
  qc.setQueryData(queryKeys.feed.saved(), feed(post("a")));
  qc.setQueryData(queryKeys.feed.community("books"), feed(post("b")));
  qc.setQueryData(queryKeys.post.detail("a"), post("a"));
  return qc;
}
const likes = (qc: QueryClient, key: readonly unknown[], index = 0) =>
  qc.getQueryData<FeedData>(key)?.pages[0]?.items[index]?.likeCount;

describe("updatePostEverywhere", () => {
  it("changes the post in every list and the single view, and no other post", () => {
    const qc = setup();
    updatePostEverywhere(qc, "a", (p) => ({ ...p, likeCount: 5 }));
    expect(likes(qc, queryKeys.feed.list("all"), 0)).toBe(5);
    expect(likes(qc, queryKeys.feed.list("all"), 1)).toBe(0);
    expect(likes(qc, queryKeys.feed.saved())).toBe(5);
    expect(likes(qc, queryKeys.feed.community("books"))).toBe(0);
    expect(qc.getQueryData<PostDTO>(queryKeys.post.detail("a"))?.likeCount).toBe(5);
  });

  it("does not create a single-post entry that was not cached", () => {
    const qc = setup();
    updatePostEverywhere(qc, "b", (p) => ({ ...p, likeCount: 1 }));
    expect(qc.getQueryData(queryKeys.post.detail("b"))).toBeUndefined();
  });
});

describe("snapshotPost and rollbackPost", () => {
  it("restore every list and the single view after an optimistic change", async () => {
    const qc = setup();
    const snapshot = await snapshotPost(qc, "a");
    updatePostEverywhere(qc, "a", (p) => ({ ...p, likeCount: 9 }));
    expect(likes(qc, queryKeys.feed.list("all"))).toBe(9);
    rollbackPost(qc, "a", snapshot);
    expect(likes(qc, queryKeys.feed.list("all"))).toBe(0);
    expect(likes(qc, queryKeys.feed.saved())).toBe(0);
    expect(qc.getQueryData<PostDTO>(queryKeys.post.detail("a"))?.likeCount).toBe(0);
  });

  it("does nothing when there is no snapshot", () => {
    const qc = setup();
    expect(() => rollbackPost(qc, "a", undefined)).not.toThrow();
  });
});
