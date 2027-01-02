import LoadMoreError from "./LoadMoreError";
import { useSecurityEvents } from "../hooks/useSecurityEvents";
import { describeSecurityEvent, formatEventTime } from "../lib/securityEvents";

/**
 * Settings: what happened to this account in the last 90 days (sign-ins, password resets and
 * so on), so anything that was not the owner stands out. Only the owner can see this list.
 */
export default function SecurityActivity() {
  const list = useSecurityEvents();
  const events = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section className="card privacy-settings" aria-labelledby="security-activity-title">
      <h2 id="security-activity-title" className="push-title">
        Security activity
      </h2>
      <p className="muted small">
        Sign-ins and other changes to your account in the last 90 days. If you see something that
        was not you, change your password. That also signs out your other devices. The network is
        shortened and only the browser and system are kept, so it is a hint, not an exact place.
      </p>
      {list.isLoading && <p className="muted small">Loading…</p>}
      {list.isError && !list.isFetchNextPageError && (
        <p className="error" role="alert">
          Could not load your security activity.
        </p>
      )}
      {list.isSuccess && events.length === 0 && (
        <p className="muted small">Nothing has been recorded yet.</p>
      )}
      {events.length > 0 && (
        <ul className="person-list" aria-label="Security activity">
          {events.map((e) => (
            <li key={e.id} className="person-row">
              <span className="person-text">
                <span className="person-username">{describeSecurityEvent(e.type)}</span>
                <span className="muted small">
                  <time dateTime={e.createdAt}>{formatEventTime(e.createdAt)}</time> · {e.device}
                  {e.ip ? ` · ${e.ip}` : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {list.isFetchNextPageError && !list.isFetchingNextPage && (
        <LoadMoreError what="activity" onRetry={() => void list.fetchNextPage()} />
      )}
      {list.hasNextPage && (list.isFetchingNextPage || !list.isFetchNextPageError) && (
        <button
          type="button"
          className="btn btn-outline"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? "Loading…" : "Show older activity"}
        </button>
      )}
    </section>
  );
}
