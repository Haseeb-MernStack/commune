import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { createPollingBackoff } from "../lib/pollingBackoff";
import { queryKeys, queryPolicy } from "../lib/queryKeys";

export interface BadgeCounts {
  notifications: number;
  messages: number;
}

const badgeCountsBackoff = createPollingBackoff<BadgeCounts>({
  baseMs: 30_000,
  maxMs: 180_000,
  connectedMs: 180_000,
  fingerprint: (data) => (data ? `${data.notifications}:${data.messages}` : ""),
});

/** Both header badge counts from one polled request. */
export function useBadgeCounts(enabled = true) {
  return useQuery({
    queryKey: queryKeys.badgeCounts(),
    queryFn: ({ signal }) => api<BadgeCounts>("/me/counts", { signal }),
    enabled,
    ...queryPolicy.realtime,
    refetchInterval: badgeCountsBackoff.interval,
    refetchOnReconnect: "always",
  });
}

/** Marks the next poll as a change so both badges refresh promptly after something is read. */
export function resetBadgeCountsBackoff() {
  badgeCountsBackoff.reset();
}
