import { useEffect, useState } from "react";
import Composer from "../components/Composer";
import EmptyState from "../components/EmptyState";
import { Link } from "react-router-dom";
import PostList from "../components/PostList";
import { useFeed } from "../hooks/usePosts";
import { usePullToRefresh } from "../hooks/usePullToRefresh";
import type { FeedType } from "../hooks/usePosts";
import { useAuth } from "../store/auth";

const TABS: Array<{ id: FeedType; label: string; empty: string }> = [
  { id: "all", label: "Everyone", empty: "No posts yet. Be the first to say something." },
  {
    id: "following",
    label: "Following",
    empty: "Nothing here yet. Follow people from their profile to fill this feed.",
  },
];

const FEED_TAB_KEY = "commune:feed-tab";

function readStoredTab(): FeedType {
  try {
    return sessionStorage.getItem(FEED_TAB_KEY) === "following" ? "following" : "all";
  } catch {
    return "all";
  }
}

function storeTab(tab: FeedType): void {
  try {
    sessionStorage.setItem(FEED_TAB_KEY, tab);
  } catch {
    // Storage can be unavailable (private mode).
  }
}

export default function FeedPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<FeedType>(() => (user ? readStoredTab() : "all"));
  const feed = useFeed(tab);
  const active = TABS.find((t) => t.id === tab)!;
  const { pull, refreshing, ready, indicatorHeight } = usePullToRefresh(() => feed.refetch());
  const pullLabel = refreshing ? "Refreshing…" : ready ? "Release to refresh" : "Pull to refresh";
  // A signed-out visitor only ever sees "Everyone".
  useEffect(() => {
    if (!user) setTab("all");
  }, [user]);

  const selectTab = (next: FeedType) => {
    setTab(next);
    storeTab(next);
  };

  return (
    <>
      <div className="pull-refresh" style={{ height: indicatorHeight }}>
        {(pull > 0 || refreshing) && (
          <div className="pull-refresh-inner" role="status">
            <span className="pull-refresh-spinner" aria-hidden="true" />
            <span>{pullLabel}</span>
          </div>
        )}
      </div>
      <Composer />
      <div className="tabs feed-tabs" role="tablist" aria-label="Feed">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={t.id === tab}
            className={`tab ${t.id === tab ? "active" : ""}`}
            onClick={() => selectTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <PostList
        query={feed}
        emptyMessage={active.empty}
        emptyState={
          tab === "following" ? (
            <EmptyState
              icon="users"
              title="Your Following feed is quiet"
              description="Follow people to see their posts here."
              action={
                <Link className="btn" to="/explore">
                  Explore people and posts
                </Link>
              }
            />
          ) : undefined
        }
      />
    </>
  );
}
