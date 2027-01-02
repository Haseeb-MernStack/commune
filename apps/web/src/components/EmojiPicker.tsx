import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { readRecent, searchEmoji, type EmojiData, type EmojiItem } from "../lib/emoji";

const COLUMNS = 8;
const RECENT_TAB = "recent";

/**
 * A small, searchable emoji picker: a search field, category tabs and a grid you can walk with the
 * arrow keys. The emoji data is loaded when the picker is first opened, so it costs nothing before.
 * `onPick` gets the emoji; `onClose` is called for Escape (the parent decides where focus goes).
 */
export default function EmojiPicker({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<EmojiData | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [recent] = useState(readRecent);
  const [tab, setTab] = useState(recent.length > 0 ? RECENT_TAB : "smileys");
  const [active, setActive] = useState(0);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    import("../data/emoji.json")
      .then((m) => live && setData((m.default ?? m) as EmojiData))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => searchRef.current?.focus(), []);

  // Escape closes it from anywhere inside; the parent decides where focus goes.
  useEffect(() => {
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [onClose]);

  const byChar = useMemo(() => {
    const map = new Map<string, EmojiItem>();
    data?.categories.forEach((c) => c.emoji.forEach((i) => map.set(i.e, i)));
    return map;
  }, [data]);

  const searching = query.trim() !== "";
  const items: EmojiItem[] = useMemo(() => {
    if (!data) return [];
    if (searching) return searchEmoji(data, query);
    if (tab === RECENT_TAB) {
      return recent.map((e) => byChar.get(e) ?? { e, n: "recent emoji", k: "" });
    }
    return data.categories.find((c) => c.id === tab)?.emoji ?? [];
  }, [data, searching, query, tab, recent, byChar]);

  const rows = useMemo(() => {
    const out: EmojiItem[][] = [];
    for (let i = 0; i < items.length; i += COLUMNS) out.push(items.slice(i, i + COLUMNS));
    return out;
  }, [items]);

  const move = (to: number) => {
    const next = Math.max(0, Math.min(items.length - 1, to));
    setActive(next);
    cells.current[next]?.focus();
  };

  const onGridKey = (e: KeyboardEvent) => {
    const keys: Record<string, number> = {
      ArrowRight: active + 1,
      ArrowLeft: active - 1,
      ArrowDown: active + COLUMNS,
      ArrowUp: active - COLUMNS,
      Home: 0,
      End: items.length - 1,
    };
    if (e.key in keys) {
      e.preventDefault();
      if (e.key === "ArrowUp" && active < COLUMNS) searchRef.current?.focus();
      else move(keys[e.key] as number);
    }
  };

  const tabs = [
    ...(recent.length > 0 ? [{ id: RECENT_TAB, label: "Recent" }] : []),
    ...(data?.categories.map((c) => ({ id: c.id, label: c.label })) ?? []),
  ];

  return (
    <div className="emoji-picker" role="dialog" aria-label="Emoji picker">
      <input
        ref={searchRef}
        type="search"
        className="emoji-search"
        placeholder="Search emoji"
        aria-label="Search emoji"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && items.length > 0) {
            e.preventDefault();
            move(0);
          }
        }}
      />
      {!searching && tabs.length > 0 && (
        <div className="emoji-tabs" role="tablist" aria-label="Emoji categories">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`emoji-tab${tab === t.id ? " active" : ""}`}
              onClick={() => {
                setTab(t.id);
                setActive(0);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {failed && <p className="error small">Could not load the emoji. Close this and try again.</p>}
      {!data && !failed && <p className="muted small">Loading…</p>}
      {data && items.length === 0 && (
        <p className="muted small" role="status">
          {searching ? "No emoji match that." : "Nothing here yet."}
        </p>
      )}
      {items.length > 0 && (
        <div
          className="emoji-grid"
          role="grid"
          aria-label="Emoji"
          tabIndex={-1}
          onKeyDown={onGridKey}
        >
          {rows.map((row, r) => (
            <div key={r} role="row" className="emoji-row">
              {row.map((item, c) => {
                const index = r * COLUMNS + c;
                return (
                  <span key={`${item.e}-${index}`} role="gridcell">
                    <button
                      type="button"
                      className="emoji-cell"
                      ref={(el) => {
                        cells.current[index] = el;
                      }}
                      tabIndex={index === active ? 0 : -1}
                      aria-label={item.n}
                      title={item.n}
                      onFocus={() => setActive(index)}
                      onClick={() => onPick(item.e)}
                    >
                      {item.e}
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
