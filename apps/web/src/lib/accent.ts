// Accent colour preference helpers. Mirrors lib/theme.ts and lib/textSize.ts: the choice is stored
// in localStorage and applied to <html> as data-accent before first paint by the inline script in
// apps/web/index.html. Keep the two in sync. The colours themselves live in styles/theme.css
// (`:root[data-accent="…"]`); the values here are only for the swatches in Settings, and
// accent.test.ts checks that both agree and that every pair is readable.

export type AccentId = "default" | "ocean" | "teal" | "forest" | "plum" | "rose" | "copper";

export interface AccentOption {
  id: AccentId;
  label: string;
  /** --accent in the light theme (also the swatch). */
  light: string;
  /** --accent in the dark theme. */
  dark: string;
}

/** The choices offered in Settings, in display order. "default" is the original midnight blue. */
export const ACCENT_OPTIONS: readonly AccentOption[] = [
  { id: "default", label: "Midnight", light: "#1b2559", dark: "#aeb9ff" },
  { id: "ocean", label: "Ocean", light: "#0b5cad", dark: "#8ec5ff" },
  { id: "teal", label: "Teal", light: "#0a6a63", dark: "#7fe0d4" },
  { id: "forest", label: "Forest", light: "#1d6b2a", dark: "#9be39f" },
  { id: "plum", label: "Plum", light: "#7b2a8c", dark: "#e3a8f2" },
  { id: "rose", label: "Rose", light: "#b01f4f", dark: "#ffa6c0" },
  { id: "copper", label: "Copper", light: "#9a4700", dark: "#ffc27d" },
];

export const ACCENT_STORAGE_KEY = "commune_accent";

function isAccentId(value: unknown): value is AccentId {
  return ACCENT_OPTIONS.some((option) => option.id === value);
}

/** Read the saved choice. Falls back to "default" when nothing valid is saved or storage is blocked. */
export function getAccentPreference(): AccentId {
  try {
    const stored = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    return isAccentId(stored) ? stored : "default";
  } catch {
    return "default";
  }
}

/**
 * Save the choice and apply it by setting data-accent on <html>. Unknown values are treated as
 * "default". Storage is best effort: when blocked, the colour still applies for this visit.
 */
export function applyAccentPreference(preference: AccentId): AccentId {
  const accent = isAccentId(preference) ? preference : "default";
  try {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // Storage blocked: the colour still applies for this visit.
  }
  document.documentElement.dataset.accent = accent;
  return accent;
}
