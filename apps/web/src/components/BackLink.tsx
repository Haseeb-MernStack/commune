import type { MouseEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

/**
 * "Back" link for detail pages. When the page was reached from another page of the app it
 * goes back in history, so people return to the profile, community or search they came from.
 * When the page was opened directly (a shared link, a new tab) there is nothing to go back
 * to inside the app, so it leads to the feed.
 */
export default function BackLink() {
  const location = useLocation();
  const navigate = useNavigate();
  // React Router gives the first entry of a session the key "default".
  const cameFromApp = location.key !== "default";

  if (!cameFromApp) {
    return (
      <Link to="/" className="muted">
        ← Back to feed
      </Link>
    );
  }

  const goBack = (e: MouseEvent<HTMLAnchorElement>) => {
    // Keep opening in a new tab working; only a plain click goes back.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(-1);
  };

  return (
    <Link to="/" className="muted" onClick={goBack}>
      ← Back
    </Link>
  );
}
