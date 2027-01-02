import { useInfiniteQuery } from "@tanstack/react-query";
import type { Page, SecurityEventDTO } from "@commune/shared";
import { api, withQuery } from "../lib/api";
import { queryKeys } from "../lib/queryKeys";

/** The signed-in person's own security activity, newest first, a page at a time. */
export function useSecurityEvents() {
  return useInfiniteQuery({
    queryKey: queryKeys.securityEvents(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<SecurityEventDTO>>(withQuery("/users/me/security-events", { cursor: pageParam }), {
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // A list people look at to spot something odd should not be served from a stale cache.
    staleTime: 0,
  });
}
