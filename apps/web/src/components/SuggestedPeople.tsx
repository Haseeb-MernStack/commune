import { useState } from "react";
import { Link } from "react-router-dom";
import type { SuggestedPersonDTO } from "@commune/shared";
import Avatar from "./Avatar";
import Icon from "./Icon";
import PlusBadge from "./PlusBadge";
import { RowsSkeleton } from "./Skeleton";
import { useSuggestions, useToggleFollow } from "../hooks/useSocial";
import { addDismissed, readDismissed } from "../lib/dismissed";
import { useAuth } from "../store/auth";

function reason(person: SuggestedPersonDTO): string | null {
  if (person.followsYou) return "Follows you";
  if (person.mutualCount === 1) return "Followed by 1 person you follow";
  if (person.mutualCount > 1) return `Followed by ${person.mutualCount} people you follow`;
  return null;
}

function Row({ person, onDismiss }: { person: SuggestedPersonDTO; onDismiss: () => void }) {
  const toggle = useToggleFollow(person.username);
  const why = reason(person);
  return (
    <li className="suggest-row">
      <Link to={`/u/${person.username}`} className="person-main">
        <Avatar username={person.username} url={person.avatarUrl} size={40} />
        <span className="person-text">
          <span className="person-name">
            <span className="person-username">@{person.username}</span>
            <PlusBadge plus={person.plus} />
          </span>
          {person.bio && <span className="person-bio">{person.bio}</span>}
          {why && <span className="suggest-why">{why}</span>}
        </span>
      </Link>
      <div className="suggest-actions">
        <button
          type="button"
          className="btn person-follow"
          onClick={() => toggle.mutate()}
          disabled={toggle.isPending}
          aria-label={`Follow @${person.username}`}
        >
          Follow
        </button>
        <button
          type="button"
          className="icon-btn suggest-dismiss"
          onClick={onDismiss}
          aria-label={`Dismiss @${person.username}`}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </li>
  );
}

/**
 * "Who to follow": up to five people from the API. Only for signed-in people; it shows a loading
 * state, and renders nothing when there is nobody to suggest or the request fails (a missing
 * suggestion box must never get in the way of the page).
 */
export default function SuggestedPeople({ className = "" }: { className?: string }) {
  const { user } = useAuth();
  const query = useSuggestions(Boolean(user));
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);

  if (!user || query.isError) return null;
  if (query.isLoading) {
    return (
      <section className={`card suggest-card ${className}`} aria-label="Who to follow">
        <strong className="suggest-title">Who to follow</strong>
        <RowsSkeleton count={3} avatar={40} />
      </section>
    );
  }
  const people = (query.data ?? []).filter((p) => !dismissed.includes(p.id));
  if (people.length === 0) return null;

  return (
    <section className={`card suggest-card ${className}`} aria-label="Who to follow">
      <strong className="suggest-title">Who to follow</strong>
      <ul className="suggest-list">
        {people.map((p) => (
          <Row key={p.id} person={p} onDismiss={() => setDismissed(addDismissed(p.id))} />
        ))}
      </ul>
    </section>
  );
}
