import { useInfiniteQuery } from "@tanstack/react-query";
import type { Page, PostDTO, UserSummaryDTO } from "@commune/shared";
import { api, withQuery } from "../lib/api";

// The server's `nextCursor` is an opaque position, sent back as `cursor` for the next page.
export function useSearchPosts(q: string) {
  return useInfiniteQuery({
    queryKey: ["search", "posts", q],
    enabled: q.length >= 2,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<Page<PostDTO>>(withQuery("/search/posts", { q, cursor: pageParam })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useSearchUsers(q: string) {
  return useInfiniteQuery({
    queryKey: ["search", "users", q],
    enabled: q.length >= 2,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<Page<UserSummaryDTO>>(withQuery("/search/users", { q, cursor: pageParam })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
