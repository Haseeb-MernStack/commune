import { FROM_VALUES, MEDIA_VALUES, SINCE_LABELS, SINCE_VALUES } from "../lib/searchFilters";

type Since = (typeof SINCE_VALUES)[number];
type Media = (typeof MEDIA_VALUES)[number];
type From = (typeof FROM_VALUES)[number];

/**
 * Narrows post search by date, by whether there is an image, and by whose posts. The values live
 * in the URL (the page passes them in), so a reload or a shared link shows the same results.
 * `status` is a short sentence about the results, read out politely when it changes.
 */
export default function SearchFilters({
  since,
  media,
  from,
  onSince,
  onMedia,
  onFrom,
  onClear,
  status,
}: {
  since: Since;
  media: Media;
  from: From;
  onSince: (v: Since) => void;
  onMedia: (v: Media) => void;
  onFrom: (v: From) => void;
  onClear: () => void;
  status: string;
}) {
  const active = since !== "any" || media !== "any" || from !== "anyone";
  return (
    <div className="search-filters" role="group" aria-label="Filter posts">
      <label>
        <span className="muted small">Posted</span>
        <select value={since} onChange={(e) => onSince(e.target.value as Since)}>
          {SINCE_VALUES.map((v) => (
            <option key={v} value={v}>
              {SINCE_LABELS[v]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="muted small">Media</span>
        <select value={media} onChange={(e) => onMedia(e.target.value as Media)}>
          <option value="any">All posts</option>
          <option value="image">With images</option>
        </select>
      </label>
      <label>
        <span className="muted small">From</span>
        <select value={from} onChange={(e) => onFrom(e.target.value as From)}>
          <option value="anyone">Everyone</option>
          <option value="following">People I follow</option>
        </select>
      </label>
      {active && (
        <button type="button" className="btn btn-ghost" onClick={onClear}>
          Clear filters
        </button>
      )}
      <p className="muted small search-filters-status" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
