import { useInfiniteQuery } from "@tanstack/react-query";
import type { Page, PostDTO } from "@commune/shared";
import { pageParams } from "../lib/pageSize";
import { api, withQuery } from "../lib/api";
import { queryPolicy } from "../lib/queryKeys";

/** Latest free posts, readable without logging in. */
export function usePublicPosts() {
  return useInfiniteQuery({
    queryKey: ["public", "posts"],
    ...queryPolicy.publicPosts,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<PostDTO>>(withQuery("/public/posts", pageParams(pageParam)), { signal }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Trending free posts from the last day, readable without logging in. */
export function useTrendingPosts(enabled = true) {
  return useInfiniteQuery({
    queryKey: ["public", "posts", "trending"],
    ...queryPolicy.publicPosts,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<PostDTO>>(withQuery("/public/posts/trending", { cursor: pageParam }), { signal }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
}
