import type { ReactNode } from "react";
import BackToTop from "./BackToTop";
import Icon from "./Icon";
import LoadMoreError from "./LoadMoreError";
import PostCard from "./PostCard";
import { PostListSkeleton } from "./Skeleton";
import { useLoadMoreOnVisible } from "../hooks/useInfiniteScroll";
import { useScrollAnchor } from "../hooks/useScrollAnchor";
import type { useFeed } from "../hooks/usePosts";

/** Renders any infinite post query: loading, error, empty state, posts and "Load more". */
export default function PostList({
  query,
  emptyMessage,
  emptyState,
  highlight,
}: {
  query: ReturnType<typeof useFeed>;
  emptyMessage: string;
  emptyState?: ReactNode;
  highlight?: string;
}) {
  const posts = query.data?.pages.flatMap((p) => p.items) ?? [];
  const { hasNextPage, isFetchingNextPage, isError, isFetchNextPageError, fetchNextPage } = query;
  const { hasPreviousPage, isFetchingPreviousPage, fetchPreviousPage } = query;
  // Lists keep a window of pages (lib/postWindow.ts). Reaching the top of the window loads the
  // pages that were dropped, and the reader's place on screen does not move.
  const topSentinel = useLoadMoreOnVisible(
    () => void fetchPreviousPage(),
    Boolean(hasPreviousPage) && !isFetchingPreviousPage && !isError,
  );
  useScrollAnchor(posts[0]?.id, isFetchingNextPage || Boolean(isFetchingPreviousPage));
  // Fetch the next page before the reader reaches the end.
  const sentinel = useLoadMoreOnVisible(
    () => void fetchNextPage(),
    hasNextPage && !isFetchingNextPage && (!isError || isFetchNextPageError),
    isFetchNextPageError,
  );
  return (
    <>
      {query.isLoading && <PostListSkeleton />}
      {query.isError && !isFetchNextPageError && (
        <p className="error center" role="alert">
          {query.error.message}
        </p>
      )}
      {query.isSuccess &&
        posts.length === 0 &&
        !query.hasNextPage &&
        !query.isFetchingNextPage &&
        (emptyState ?? <p className="muted center">{emptyMessage}</p>)}
      {hasPreviousPage && <div ref={topSentinel} aria-hidden="true" />}
      {isFetchingPreviousPage && <PostListSkeleton count={1} />}
      {posts.map((post, index) => (
        <PostCard
          key={post.id}
          post={post}
          highlight={highlight}
          priority={index === 0 && !hasPreviousPage}
        />
      ))}
      {isFetchingNextPage && <PostListSkeleton count={1} />}
      {query.hasNextPage && <div ref={sentinel} aria-hidden="true" />}
      {isFetchNextPageError && !isFetchingNextPage && (
        <LoadMoreError what="posts" onRetry={() => void fetchNextPage()} />
      )}
      {query.hasNextPage && !isFetchingNextPage && !isFetchNextPageError && (
        <button className="btn btn-ghost block" onClick={() => void query.fetchNextPage()}>
          Load more
        </button>
      )}
      {query.isSuccess && posts.length > 0 && !hasNextPage && (
        <p className="muted center feed-end" role="status">
          <Icon name="check" size={16} />
          <span>{"You're all caught up"}</span>
        </p>
      )}
      <BackToTop />
    </>
  );
}
