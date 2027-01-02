import { Link } from "react-router-dom";
import type { SuggestedPersonDTO } from "@commune/shared";
import Avatar from "./Avatar";
import PlusBadge from "./PlusBadge";
import { RowsSkeleton } from "./Skeleton";
import { useSuggestions, useToggleFollow } from "../hooks/useSocial";
import { useAuth } from "../store/auth";

/** Three people is enough for a side column; the API may return up to five. */
const SHOWN = 3;

function Row({ person }: { person: SuggestedPersonDTO }) {
  const toggle = useToggleFollow(person.username);
  return (
    <li className="suggest-row">
      <Link to={`/u/${person.username}`} className="person-main">
        <Avatar username={person.username} url={person.avatarUrl} size={40} />
        <span className="person-text">
          <span className="person-name">
            <span className="person-username">@{person.username}</span>
            <PlusBadge plus={person.plus} />
          </span>
        </span>
      </Link>
      <button
        type="button"
        className="btn person-follow"
        onClick={() => toggle.mutate()}
        disabled={toggle.isPending}
        aria-label={`Follow @${person.username}`}
      >
        Follow
      </button>
    </li>
  );
}

/**
 * "Who to follow": three people from the API (avatar, username and a Follow button). Only for signed-in people; it shows a loading
 * state, and renders nothing when there is nobody to suggest or the request fails (a missing
 * suggestion box must never get in the way of the page).
 */
export default function SuggestedPeople({
  className = "",
  enabled = true,
}: {
  className?: string;
  enabled?: boolean;
}) {
  const { user } = useAuth();
  const query = useSuggestions(Boolean(user) && enabled);

  if (!user || query.isError) return null;
  if (query.isLoading) {
    return (
      <section className={`card suggest-card ${className}`} aria-label="Who to follow">
        <strong className="suggest-title">Who to follow</strong>
        <RowsSkeleton count={SHOWN} avatar={40} />
      </section>
    );
  }
  const people = (query.data ?? []).slice(0, SHOWN);
  if (people.length === 0) return null;

  return (
    <section className={`card suggest-card ${className}`} aria-label="Who to follow">
      <strong className="suggest-title">Who to follow</strong>
      <ul className="suggest-list">
        {people.map((p) => (
          <Row key={p.id} person={p} />
        ))}
      </ul>
    </section>
  );
}
