import type { QueryClient } from "@tanstack/react-query";
import { DRAFT_PREFIX } from "./draft";
import { stopRealtime } from "./realtime";

/**
 * Browser storage that belongs to one account. Everything else under `commune*` is a device
 * preference (theme, text size, sound, cookie choice, dismissed banners, feed tab) and survives
 * sign-out, so the next person on a shared device keeps the device's settings but nothing of
 * the previous account.
 */
const ACCOUNT_KEYS = ["commune_user"];
const ACCOUNT_KEY_PREFIXES = ["commune:recent-searches:", DRAFT_PREFIX];

export function isAccountKey(key: string): boolean {
  return ACCOUNT_KEYS.includes(key) || ACCOUNT_KEY_PREFIXES.some((p) => key.startsWith(p));
}

function removeAccountKeys(storage: Storage): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && isAccountKey(key)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

/**
 * Leaves the browser with nothing of the account that just signed out (or was replaced by
 * another): the query cache, the account's stored keys and the realtime connection. Push is
 * released separately, before the logout request, while the session can still be used.
 */
export function resetClientState(queryClient: QueryClient): void {
  queryClient.clear();
  for (const storage of [globalThis.localStorage, globalThis.sessionStorage]) {
    try {
      if (storage) removeAccountKeys(storage);
    } catch {
      /* storage blocked: nothing was stored there either */
    }
  }
  stopRealtime();
}
