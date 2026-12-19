import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Page, PostDTO } from "@commune/shared";
import { api, withQuery } from "../lib/api";
import { rollbackPost, snapshotPost, updatePostEverywhere } from "../lib/cache";
import { queryKeys } from "../lib/queryKeys";

/** The signed-in person's saved posts. Keyed under "feed" so likes and edits update it too. */
export function useSaved() {
  return useInfiniteQuery({
    queryKey: queryKeys.feed.saved(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<PostDTO>>(withQuery("/posts/saved", { cursor: pageParam }), { signal }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/**
 * Saves or un-saves a post at once, then confirms with the server. If the request fails the post
 * goes back to how it was, so the bookmark never shows something that did not happen.
 */
export function useToggleBookmark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<PostDTO>(`/posts/${id}/bookmark`, { method: "POST" }),
    onMutate: async (id) => {
      const snapshot = await snapshotPost(qc, id);
      updatePostEverywhere(qc, id, (post) => ({ ...post, bookmarkedByMe: !post.bookmarkedByMe }));
      return snapshot;
    },
    onError: (_error, id, context) => rollbackPost(qc, id, context),
    onSuccess: (fresh) => {
      updatePostEverywhere(qc, fresh.id, (post) => ({
        ...post,
        bookmarkedByMe: fresh.bookmarkedByMe,
      }));
      // The Saved page loads fresh the next time it is opened.
      void qc.invalidateQueries({ queryKey: queryKeys.feed.saved(), refetchType: "none" });
    },
  });
}
