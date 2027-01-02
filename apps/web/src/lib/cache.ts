import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { Page, PostDTO } from "@commune/shared";
import { queryKeys } from "./queryKeys";

export type FeedData = InfiniteData<Page<PostDTO>>;

/**
 * Applies `change` to one post everywhere it is cached: every list of posts (home, following,
 * profile, community, Saved) and the single-post view. Use this for every flow that changes a
 * post (like, bookmark, edit, comment count) so no list is left showing the old copy.
 */
export function updatePostEverywhere(
  qc: QueryClient,
  id: string,
  change: (post: PostDTO) => PostDTO,
) {
  qc.setQueriesData<FeedData>({ queryKey: queryKeys.feed.all }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((post) => (post.id === id ? change(post) : post)),
          })),
        }
      : data,
  );
  qc.setQueryData<PostDTO>(queryKeys.post.detail(id), (post) => (post ? change(post) : post));
}

/** What a post looked like in every cached list before an optimistic change. */
export type PostSnapshot = {
  feeds: [readonly unknown[], FeedData | undefined][];
  single: PostDTO | undefined;
};

/**
 * First half of an optimistic update: stops requests that would overwrite it and remembers the
 * current copies, so `rollbackPost` can put them back if the request fails.
 */
export async function snapshotPost(qc: QueryClient, id: string): Promise<PostSnapshot> {
  await Promise.all([
    qc.cancelQueries({ queryKey: queryKeys.feed.all }),
    qc.cancelQueries({ queryKey: queryKeys.post.detail(id) }),
  ]);
  return {
    feeds: qc.getQueriesData<FeedData>({ queryKey: queryKeys.feed.all }),
    single: qc.getQueryData<PostDTO>(queryKeys.post.detail(id)),
  };
}

/** Second half: puts the remembered copies back after a failed request. */
export function rollbackPost(qc: QueryClient, id: string, snapshot: PostSnapshot | undefined) {
  for (const [key, data] of snapshot?.feeds ?? []) qc.setQueryData(key, data);
  if (snapshot?.single) qc.setQueryData(queryKeys.post.detail(id), snapshot.single);
}
