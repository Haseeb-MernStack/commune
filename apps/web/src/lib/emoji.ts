/** One emoji in the picker: the character, its name, and extra words to search by. */
export type EmojiItem = { e: string; n: string; k: string };
export type EmojiCategory = { id: string; label: string; emoji: EmojiItem[] };
export type EmojiData = { categories: EmojiCategory[] };

export const RECENT_KEY = "commune_recent_emoji";
export const RECENT_MAX = 24;

/** The last emoji the person used, newest first. Storage can be blocked, so every access is guarded. */
export function readRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string").slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Puts `emoji` first in the recent list (without duplicates) and returns the new list. */
export function pushRecent(emoji: string): string[] {
  const next = [emoji, ...readRecent().filter((e) => e !== emoji)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode or blocked storage: recents just are not remembered */
  }
  return next;
}

/** Emoji whose name or keywords contain every word of the query; names that start with it first. */
export function searchEmoji(data: EmojiData, query: string): EmojiItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const all = data.categories.flatMap((c) => c.emoji);
  const hits = all.filter((item) => {
    const hay = `${item.n} ${item.k}`;
    return words.every((w) => hay.includes(w));
  });
  const first = words[0] ?? "";
  return [
    ...hits.filter((i) => i.n.startsWith(first)),
    ...hits.filter((i) => !i.n.startsWith(first)),
  ];
}

/**
 * The text with `insert` put where the caret (or selection) is. Lengths are counted in UTF-16 units,
 * the same as the textarea's `maxLength` and the API's limit, so a character the field would
 * refuse is refused here too. Returns null when the result would be too long.
 */
export function insertAtCaret(
  value: string,
  start: number,
  end: number,
  insert: string,
  max: number,
): { value: string; caret: number } | null {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  const next = value.slice(0, from) + insert + value.slice(to);
  if (next.length > max) return null;
  return { value: next, caret: from + insert.length };
}
