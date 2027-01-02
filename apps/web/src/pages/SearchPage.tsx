import { memo, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MIN_SEARCH_LENGTH } from "@commune/shared";
import Avatar from "../components/Avatar";
import LoadMoreError from "../components/LoadMoreError";
import PlusBadge from "../components/PlusBadge";
import SearchBox, { recordRecentSearch } from "../components/SearchBox";
import PostList from "../components/PostList";
import SearchFilters from "../components/SearchFilters";
import { useSearchPosts, useSearchUsers } from "../hooks/useSearch";
import { KEEP_SCROLL, useStableCallback, useUrlState } from "../hooks/useUrlState";
import { highlightText } from "../lib/highlight";
import {
  FROM_VALUES,
  MEDIA_VALUES,
  SINCE_VALUES,
  activeFilterCount,
  type SearchFilters as SearchFiltersState,
} from "../lib/searchFilters";
import { useAuth } from "../store/auth";

/** `?type=` values; the first is the default. */
const TABS = ["people", "posts"] as const;
type Tab = (typeof TABS)[number];

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const [tab, setTab] = useUrlState("type", TABS, "people");
  // Filters for posts: in the URL, so reload, Back and a shared link keep them.
  const [since, setSince] = useUrlState("since", SINCE_VALUES, "any");
  const [media, setMedia] = useUrlState("media", MEDIA_VALUES, "any");
  const [from, setFrom] = useUrlState("from", FROM_VALUES, "anyone");
  const filters = useMemo(
    () => ({
      since: since === "any" ? undefined : since,
      hasImage: media === "image",
      following: from === "following",
    }),
    [since, media, from],
  );
  // One change to the URL for all three, so none overwrites another.
  const [, setParams] = useSearchParams();
  const clearFilters = useStableCallback(() => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of ["since", "media", "from"]) next.delete(key);
        return next;
      },
      { state: KEEP_SCROLL },
    );
  });
  const filterControls = useMemo(
    () => ({ since, media, from, setSince, setMedia, setFrom, clearFilters }),
    [since, media, from, setSince, setMedia, setFrom, clearFilters],
  );
  return (
    <SearchView q={q} tab={tab} setTab={setTab} filters={filters} filterControls={filterControls} />
  );
}

interface FilterControls {
  since: (typeof SINCE_VALUES)[number];
  media: (typeof MEDIA_VALUES)[number];
  from: (typeof FROM_VALUES)[number];
  setSince: (v: (typeof SINCE_VALUES)[number]) => void;
  setMedia: (v: (typeof MEDIA_VALUES)[number]) => void;
  setFrom: (v: (typeof FROM_VALUES)[number]) => void;
  clearFilters: () => void;
}

/** Memoized so that query parameters this page does not use never re-render it. */
const SearchView = memo(function SearchView({
  q,
  tab,
  setTab,
  filters,
  filterControls,
}: {
  q: string;
  tab: Tab;
  setTab: (tab: Tab) => void;
  filters: SearchFiltersState;
  filterControls: FilterControls;
}) {
  const { user } = useAuth();
  const users = useSearchUsers(q);
  const posts = useSearchPosts(q, filters);
  const postCount = posts.data?.pages.reduce((n, p) => n + p.items.length, 0) ?? 0;
  const postsStatus = posts.isLoading
    ? "Searching…"
    : posts.isError
      ? ""
      : postCount === 0
        ? "No posts match."
        : `${postCount}${posts.hasNextPage ? "+" : ""} ${postCount === 1 && !posts.hasNextPage ? "post" : "posts"} found.`;

  // Remember the search, newest first. The page is behind the auth guard, and
  // recordRecentSearch also refuses signed-out visitors, so nothing is stored
  // for them. Re-recording the same query is harmless: duplicates are merged.
  useEffect(() => {
    if (q.length >= MIN_SEARCH_LENGTH) recordRecentSearch(q, user?.id);
  }, [q, user?.id]);

  const people = users.data?.pages.flatMap((p) => p.items) ?? [];

  if (q.length < MIN_SEARCH_LENGTH) {
    return (
      <>
        <h1 className="search-title">Search</h1>
        <SearchBox />
        <p className="muted">
          Find people and posts. Type at least {MIN_SEARCH_LENGTH} characters.
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="search-title">Results for “{q}”</h1>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`tab ${tab === t ? "active" : ""}`}
            onClick={() => setTab(t)}
          >
            {t === "people" ? "People" : "Posts"}
          </button>
        ))}
      </div>

      {tab === "people" && (
        <>
          {users.isLoading && <p className="muted center">Searching…</p>}
          {users.isError && !users.isFetchNextPageError && (
            <p className="error center">{users.error.message}</p>
          )}
          {users.isSuccess && people.length === 0 && (
            <p className="muted center">No people found. Search matches the start of a username.</p>
          )}
          {people.map((u) => (
            <Link key={u.id} to={`/u/${u.username}`} className="card person">
              <Avatar username={u.username} url={u.avatarUrl} size={44} />
              <div>
                <strong>@{highlightText(u.username, q)}</strong> <PlusBadge plus={u.plus} />
                {u.bio && <p className="muted">{highlightText(u.bio, q)}</p>}
              </div>
            </Link>
          ))}
          {users.isFetchNextPageError && !users.isFetchingNextPage && (
            <LoadMoreError what="people" onRetry={() => void users.fetchNextPage()} />
          )}
          {users.hasNextPage && (users.isFetchingNextPage || !users.isFetchNextPageError) && (
            <button
              className="btn btn-ghost block"
              onClick={() => void users.fetchNextPage()}
              disabled={users.isFetchingNextPage}
            >
              {users.isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}

      {tab === "posts" && (
        <>
          <SearchFilters
            since={filterControls.since}
            media={filterControls.media}
            from={filterControls.from}
            onSince={filterControls.setSince}
            onMedia={filterControls.setMedia}
            onFrom={filterControls.setFrom}
            onClear={filterControls.clearFilters}
            status={postsStatus}
          />
          <PostList
            query={posts}
            emptyMessage={
              activeFilterCount(filters) > 0
                ? "No posts match those words and filters."
                : "No posts match those words."
            }
            highlight={q}
          />
        </>
      )}
    </>
  );
});
