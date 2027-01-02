/** Shown at the end of a list, in place of "Load more", when the next page failed to load. */
export default function LoadMoreError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="load-more-error">
      <p className="error center" role="alert">
        Couldn't load more {what}
      </p>
      <button type="button" className="btn btn-outline block" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}
