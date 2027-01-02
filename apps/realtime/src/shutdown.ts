const CLOSE_WITHIN_MS = 3000;
const GROUP_EVERY_MS = 100;
const MIN_GROUP = 10;
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 10_000;

/** How long one client should wait before it reconnects: random, so a restart is not followed by a rush. */
export const reconnectDelay = () =>
  Math.round(RECONNECT_MIN_MS + Math.random() * (RECONNECT_MAX_MS - RECONNECT_MIN_MS));

/** Closes connections a group at a time. However many there are, it takes at most `CLOSE_WITHIN_MS`. */
export async function closeInGroups<T>(items: T[], close: (item: T) => void): Promise<void> {
  const size = Math.max(MIN_GROUP, Math.ceil((items.length * GROUP_EVERY_MS) / CLOSE_WITHIN_MS));
  for (let i = 0; i < items.length; i += size) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, GROUP_EVERY_MS));
    items.slice(i, i + size).forEach(close);
  }
}
