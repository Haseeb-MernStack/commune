import { useInfiniteQuery } from "@tanstack/react-query";
import { MIN_SEARCH_LENGTH, type Page, type PostDTO, type UserSummaryDTO } from "@commune/shared";
import { api, withQuery } from "../lib/api";
import { NO_FILTERS, filterParams, type SearchFilters } from "../lib/searchFilters";
import { queryKeys } from "../lib/queryKeys";

// The server's `nextCursor` is an opaque position, sent back as `cursor` for the next page.
export function useSearchPosts(q: string, filters: SearchFilters = NO_FILTERS) {
  return useInfiniteQuery({
    // The filters are part of the key, so changing one starts a new search from the first page.
    queryKey: queryKeys.search.posts(q, filters),
    enabled: q.length >= MIN_SEARCH_LENGTH,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<PostDTO>>(
        withQuery("/search/posts", { q, ...filterParams(filters), cursor: pageParam }),
        { signal },
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useSearchUsers(q: string) {
  return useInfiniteQuery({
    queryKey: ["search", "users", q],
    enabled: q.length >= MIN_SEARCH_LENGTH,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<UserSummaryDTO>>(withQuery("/search/users", { q, cursor: pageParam }), { signal }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
