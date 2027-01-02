import RichText from "../components/RichText";
import { Fragment, memo } from "react";
import { Link } from "react-router-dom";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import LoadMoreError from "../components/LoadMoreError";
import PlusBadge from "../components/PlusBadge";
import SuggestedPeople from "../components/SuggestedPeople";
import AdSlot, { FEED_AD_SLOT } from "../components/AdSlot";
import RelativeTime from "../components/RelativeTime";
import { PostListSkeleton } from "../components/Skeleton";
import { useLoadMoreOnVisible } from "../hooks/useInfiniteScroll";
import { useUrlState } from "../hooks/useUrlState";
import { usePublicPosts, useTrendingPosts } from "../hooks/usePublic";
import { assetUrl } from "../lib/api";
import { useAuth } from "../store/auth";

/** One ad after every N posts. */
const AD_EVERY = 5;

/** `?tab=` values; the first is the default. */
const TABS = ["latest", "trending"] as const;
type Tab = (typeof TABS)[number];

/**
 * Public, read-only page for visitors who aren't logged in (and for search engines and ad
 * reviewers). It is the only page that shows ads, because ads must only appear on pages that
 * Google's crawler can actually read, which the logged-in app is not.
 */
export default function ExplorePage() {
  const [tab, setTab] = useUrlState("tab", TABS, "latest");
  return <ExploreView tab={tab} setTab={setTab} />;
}

/** Memoized so that query parameters this page does not use never re-render it. */
const ExploreView = memo(function ExploreView({
  tab,
  setTab,
}: {
  tab: Tab;
  setTab: (tab: Tab) => void;
}) {
  const { user } = useAuth();
  const latest = usePublicPosts();
  const trending = useTrendingPosts(tab === "trending");
  const query = tab === "trending" ? trending : latest;
  const posts = query.data?.pages.flatMap((p) => p.items) ?? [];
  const { hasNextPage, isFetchingNextPage, isError, isFetchNextPageError, fetchNextPage } = query;
  const sentinel = useLoadMoreOnVisible(
    () => void fetchNextPage(),
    hasNextPage && !isFetchingNextPage && (!isError || isFetchNextPageError),
    isFetchNextPageError,
  );

  return (
    <>
      <section className="explore-hero">
        <div className="hero-art" aria-hidden="true">
          <span className="blob b1" />
          <span className="blob b2" />
          <span className="blob b3" />
        </div>
        <h1>A home for your communities</h1>
        <p>Post, follow people, chat and keep up with the news. Free to join and open source.</p>
        {!user && (
          <div className="row">
            <Link className="btn" to="/register">
              Create account
            </Link>
            <Link className="btn btn-outline" to="/login">
              Log in
            </Link>
          </div>
        )}
      </section>
      {/* The right column already shows this on wide screens. */}
      {user && <SuggestedPeople className="suggest-inline" />}
      <div className="tabs" role="tablist" aria-label="Explore posts">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "latest"}
          className={tab === "latest" ? "active" : ""}
          onClick={() => setTab("latest")}
        >
          Latest
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "trending"}
          className={tab === "trending" ? "active" : ""}
          onClick={() => setTab("trending")}
        >
          Trending
        </button>
      </div>
      {query.isLoading && <PostListSkeleton />}
      {query.isError && !isFetchNextPageError && (
        <p className="error center">{query.error.message}</p>
      )}
      {query.isSuccess && posts.length === 0 && (
        <p className="muted center">
          {tab === "trending"
            ? "Nothing trending in the last day yet."
            : "Nothing here yet. Be the first to post!"}
        </p>
      )}
      {posts.map((post, i) => (
        <Fragment key={post.id}>
          <article className="card post post-head">
            <Avatar username={post.author.username} url={post.author.avatarUrl} />
            <div className="post-main">
              <div className="post-meta">
                <strong className="user-link">@{post.author.username}</strong>
                <PlusBadge plus={post.author.plus} />
                <span className="muted">
                  · <RelativeTime value={post.createdAt} />
                </span>
              </div>
              {post.content && (
                <p className="post-body">
                  <RichText text={post.content} />
                </p>
              )}
              {post.imageUrl && (
                <img
                  className="post-image"
                  src={assetUrl(post.imageUrl)}
                  alt={post.imageAlt || `Post by @${post.author.username}`}
                  loading="lazy"
                />
              )}
              <p className="post-foot muted">
                <span className="metric">
                  <Icon name="heart" size={17} /> {post.likeCount}
                </span>
                <span className="metric">
                  <Icon name="comment" size={17} /> {post.commentCount}
                </span>
                <Link to={user ? `/posts/${post.id}` : "/login"}>
                  {user ? "Open post" : "Log in to join in"}
                </Link>
              </p>
            </div>
          </article>
          {(i + 1) % AD_EVERY === 0 && <AdSlot slot={FEED_AD_SLOT} />}
        </Fragment>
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
    </>
  );
});
