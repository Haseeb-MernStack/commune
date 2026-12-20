/**
 * People the signed-in person dismissed from "Who to follow". Kept for the browser session only
 * (sessionStorage), so a fresh visit may suggest them again. Storage can be missing or blocked,
 * so every access is guarded and the list then just lives in memory for the page.
 */
const KEY = "commune:dismissed-suggestions";
const MAX = 100;

let memory: string[] = [];

export function readDismissed(): string[] {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    // Fall back to the in-memory copy below.
  }
  return memory;
}

export function addDismissed(id: string): string[] {
  const next = [...readDismissed().filter((v) => v !== id), id].slice(-MAX);
  memory = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not saved; still hidden until the page is reloaded.
  }
  return next;
}
