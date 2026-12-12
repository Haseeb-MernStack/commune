import { memo, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MIN_SEARCH_LENGTH } from "@commune/shared";
import Avatar from "../components/Avatar";
import PlusBadge from "../components/PlusBadge";
import SearchBox, { recordRecentSearch } from "../components/SearchBox";
import PostList from "../components/PostList";
import { useSearchPosts, useSearchUsers } from "../hooks/useSearch";
import { useUrlState } from "../hooks/useUrlState";
import { highlightText } from "../lib/highlight";
import { useAuth } from "../store/auth";

/** `?type=` values; the first is the default. */
const TABS = ["people", "posts"] as const;
type Tab = (typeof TABS)[number];

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const [tab, setTab] = useUrlState("type", TABS, "people");
  return <SearchView q={q} tab={tab} setTab={setTab} />;
}

/** Memoized so that query parameters this page does not use never re-render it. */
const SearchView = memo(function SearchView({
  q,
  tab,
  setTab,
}: {
  q: string;
  tab: Tab;
  setTab: (tab: Tab) => void;
}) {
  const { user } = useAuth();
  const users = useSearchUsers(q);
  const posts = useSearchPosts(q);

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
          {users.isError && <p className="error center">{users.error.message}</p>}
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
          {users.hasNextPage && (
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
        <PostList query={posts} emptyMessage="No posts match those words." highlight={q} />
      )}
    </>
  );
});
