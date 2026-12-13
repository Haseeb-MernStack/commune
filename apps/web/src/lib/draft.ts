/**
 * The post someone is writing, kept per account so a refresh, a closed tab or a dropped
 * connection does not lose it. `commune:draft:` is also in the account key prefixes in
 * clientState, so signing out removes the draft instead of handing it to the next person.
 */
export const DRAFT_PREFIX = "commune:draft:";

/** How long the composer waits after the last keystroke before saving. */
export const DRAFT_SAVE_DELAY = 500;

const storageKey = (userId: string) => `${DRAFT_PREFIX}${userId}`;

/** The stored draft, or an empty string when there is none or storage is blocked. */
export function readDraft(userId: string | undefined): string {
  if (!userId) return "";
  try {
    return window.localStorage.getItem(storageKey(userId)) ?? "";
  } catch {
    return "";
  }
}

/** Save a draft, or remove it when there is nothing worth keeping. */
export function writeDraft(userId: string | undefined, text: string): void {
  if (!userId) return;
  try {
    if (text.trim() === "") window.localStorage.removeItem(storageKey(userId));
    else window.localStorage.setItem(storageKey(userId), text);
  } catch {
    // Storage blocked (private mode, quota, disabled cookies): the composer still works.
  }
}

/** Drop the draft, after a post was sent or the person discarded it. */
export function clearDraft(userId: string | undefined): void {
  if (!userId) return;
  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // Nothing stored, or storage blocked: nothing to drop.
  }
}
