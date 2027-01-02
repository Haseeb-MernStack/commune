import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../store/auth";
import { useCommunity, useCommunityMembers } from "../hooks/useCommunities";
import { useLoadMoreOnVisible } from "../hooks/useInfiniteScroll";
import { RowsSkeleton } from "../components/Skeleton";
import LoadMoreError from "../components/LoadMoreError";
import Icon from "../components/Icon";
import { PersonRow } from "./FollowListPage";

export default function CommunityMembersPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const { user: me } = useAuth();
  const { data: community } = useCommunity(slug);
  const {
    data,
    isLoading,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useCommunityMembers(slug);
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const sentinelRef = useLoadMoreOnVisible(
    () => void fetchNextPage(),
    hasNextPage && !isFetchingNextPage && (!isError || isFetchNextPageError),
    isFetchNextPageError,
  );

  if (isError && !isFetchNextPageError) {
    throw error;
  }

  const count = community?.memberCount ?? items.length;
  const countLabel = `${count} ${count === 1 ? "member" : "members"}`;

  return (
    <div className="page">
      <header className="page-head">
        <button className="icon-button" onClick={() => navigate(-1)} aria-label="Go back">
          <Icon name="back" />
        </button>
        <div>
          <h1>Members</h1>
          <p className="muted">
            c/{community?.slug ?? slug} · {countLabel}
          </p>
        </div>
      </header>
      {isLoading ? (
        <RowsSkeleton count={8} avatar={48} />
      ) : items.length === 0 ? (
        <p className="muted">No members yet.</p>
      ) : (
        <>
          <ul className="person-list">
            {items.map((member) => (
              <PersonRow
                key={member.id}
                person={member}
                isMe={member.id === me?.id}
                isOwner={member.role === "owner"}
              />
            ))}
          </ul>
          <div ref={sentinelRef} />
          {isFetchNextPageError && !isFetchingNextPage && (
            <LoadMoreError what="members" onRetry={() => void fetchNextPage()} />
          )}
          {hasNextPage && (isFetchingNextPage || !isFetchNextPageError) && (
            <button
              className="btn btn-outline load-more"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
