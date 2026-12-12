import { useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { MIN_SEARCH_LENGTH } from "@commune/shared";
import { useAuth } from "../store/auth";

export { MIN_SEARCH_LENGTH };

/** One list per account, so people sharing a browser never see each other's searches. */
const storageKey = (userId: string) => `commune:recent-searches:${userId}`;
const MAX_RECENT = 5;

/** The stored recent searches, newest first. Empty when storage is blocked. */
export function loadRecentSearches(userId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string").slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/**
 * Remember a search, newest first with duplicates merged. Nothing is stored
 * for signed-out visitors, and nothing is stored when storage is blocked.
 */
export function recordRecentSearch(query: string, userId: string | undefined): void {
  if (!userId) return;
  try {
    const previous = loadRecentSearches(userId).filter((item) => item !== query);
    const next = [query, ...previous].slice(0, MAX_RECENT);
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Storage blocked (private mode, quota, disabled cookies): search still works.
  }
}

export function removeRecentSearch(query: string, userId: string): void {
  try {
    window.localStorage.setItem(
      storageKey(userId),
      JSON.stringify(loadRecentSearches(userId).filter((item) => item !== query)),
    );
  } catch {
    // The in-memory list is already updated; nothing else to do.
  }
}

export function clearRecentSearches(userId: string): void {
  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // The in-memory list is already cleared; nothing else to do.
  }
}

/** Header search field. Submitting goes to /search?q=... */
export default function SearchBox() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const [text, setText] = useState(params.get("q") ?? "");
  const [recent, setRecent] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [tooShort, setTooShort] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const showRecent = open && text.trim() === "" && recent.length > 0;

  const runSearch = (query: string) => {
    const q = query.trim();
    if (q.length < MIN_SEARCH_LENGTH) {
      setTooShort(true);
      setOpen(false);
      setActive(-1);
      return;
    }
    setTooShort(false);
    recordRecentSearch(q, user?.id);
    setText(q);
    setOpen(false);
    setActive(-1);
    navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const selected = showRecent && active >= 0 ? recent[active] : undefined;
    if (selected) {
      runSearch(selected);
      return;
    }
    runSearch(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && showRecent) {
      e.preventDefault();
      setActive((current) => (current + 1) % recent.length);
    } else if (e.key === "ArrowUp" && showRecent) {
      e.preventDefault();
      setActive((current) => (current <= 0 ? recent.length - 1 : current - 1));
    } else if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  };

  const removeOne = (query: string) => {
    if (user) removeRecentSearch(query, user.id);
    setRecent((items) => items.filter((item) => item !== query));
    setActive(-1);
    inputRef.current?.focus();
  };

  const clearAll = () => {
    if (user) clearRecentSearches(user.id);
    setRecent([]);
    setActive(-1);
    inputRef.current?.focus();
  };

  return (
    <form className="search-box" role="search" onSubmit={submit} style={{ position: "relative" }}>
      <input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        // The box shows its own recent searches; the browser's list would cover them.
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        role="combobox"
        aria-autocomplete="list"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setTooShort(false);
          setActive(-1);
        }}
        onFocus={() => {
          if (user) setRecent(loadRecentSearches(user.id));
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        placeholder="Search people and posts"
        aria-label="Search people and posts"
        aria-expanded={showRecent}
        aria-controls={showRecent ? "recent-searches" : undefined}
        aria-activedescendant={showRecent && active >= 0 ? `recent-search-${active}` : undefined}
        maxLength={50}
      />
      {tooShort && (
        <p
          role="status"
          className="muted small"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            margin: 0,
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "4px 8px",
            zIndex: 50,
          }}
        >
          Type at least {MIN_SEARCH_LENGTH} characters
        </p>
      )}
      {showRecent && (
        <div
          id="recent-searches"
          role="listbox"
          tabIndex={-1}
          aria-label="Recent searches"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 50,
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: 4,
          }}
        >
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {recent.map((item, index) => (
              <li
                key={item}
                id={`recent-search-${index}`}
                role="option"
                aria-selected={index === active}
                style={
                  index === active
                    ? { outline: "2px solid var(--accent)", outlineOffset: -2 }
                    : undefined
                }
              >
                <button type="button" onClick={() => runSearch(item)}>
                  {item}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item} from recent searches`}
                  onClick={() => removeOne(item)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={clearAll}>
            Clear all
          </button>
        </div>
      )}
    </form>
  );
}
