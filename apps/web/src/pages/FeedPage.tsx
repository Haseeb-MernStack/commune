import { useEffect, useRef, useState } from "react";
import Composer from "../components/Composer";
import EmptyState from "../components/EmptyState";
import { Link } from "react-router-dom";
import PostList from "../components/PostList";
import { useFeed } from "../hooks/usePosts";
import { usePullToRefresh } from "../hooks/usePullToRefresh";
import { useSwipeTabs } from "../hooks/useSwipeTabs";
import type { SwipeDirection } from "../hooks/useSwipeTabs";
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

  const [slide, setSlide] = useState<SwipeDirection | null>(null);
  const swipeArea = useRef<HTMLDivElement>(null);

  const selectTab = (next: FeedType) => {
    setSlide(null);
    setTab(next);
    storeTab(next);
  };

  // On touch screens a sideways swipe moves to the next or previous feed. A signed-out visitor
  // has only "Everyone", so there is nowhere to swipe to.
  useSwipeTabs(
    swipeArea,
    (direction) => {
      const index = TABS.findIndex((t) => t.id === tab);
      const next = TABS[index + (direction === "next" ? 1 : -1)];
      if (!next) return;
      setSlide(direction);
      setTab(next.id);
      storeTab(next.id);
    },
    Boolean(user),
  );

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
      <div ref={swipeArea} className="feed-swipe">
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
        <div
          className={slide ? `feed-slide feed-slide-${slide}` : undefined}
          onAnimationEnd={() => setSlide(null)}
        >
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
        </div>
      </div>
    </>
  );
}
