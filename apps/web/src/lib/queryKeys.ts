/**
 * Every React Query key in one place. Keys are hierarchical: invalidating or updating a short key
 * (`queryKeys.feed.all`) reaches every longer one that starts with it (`queryKeys.feed.list("all")`),
 * which is how React Query matches. Build a key here, never inline, so a typo cannot make an
 * invalidation silently miss.
 *
 * Keys migrated to the factory so far: feed, post and comments. The rest are listed here with the
 * exact shape the hooks use today, so the other hook families can move over one at a time.
 */
import { NO_FILTERS, type SearchFilters } from "./searchFilters";

export type FeedKind = "all" | "following";

const lower = (value: string) => value.toLowerCase();

const MINUTE = 60_000;

/**
 * Cache freshness (`staleTime`) and retention (`gcTime`) per query family.
 *
 * Defaults in `main.tsx` (`staleTime: 30s`, `gcTime: 15m`) are kept as the fallback for unmigrated
 * queries. Policies here match how fast each data family actually changes, while mutations still
 * explicitly invalidate affected keys so a user's own changes appear immediately.
 */
export const queryPolicy = {
  profile: { staleTime: 5 * MINUTE, gcTime: 30 * MINUTE },
  privacy: { staleTime: 5 * MINUTE, gcTime: 30 * MINUTE },
  communities: { staleTime: 2 * MINUTE, gcTime: 15 * MINUTE },
  news: { staleTime: 10 * MINUTE, gcTime: 30 * MINUTE },
  publicPosts: { staleTime: MINUTE, gcTime: 15 * MINUTE },
  feed: { staleTime: 30_000, gcTime: 15 * MINUTE },
  suggestions: { staleTime: MINUTE, gcTime: 15 * MINUTE },
  notifications: { staleTime: 0, gcTime: 15 * MINUTE },
  conversations: { staleTime: 0, gcTime: 15 * MINUTE },
  realtime: { staleTime: 0, gcTime: 5 * MINUTE },
} as const;

export const queryKeys = {
  /** Every list of posts. Invalidating `feed.all` also reaches community, profile and Saved lists. */
  feed: {
    all: ["feed"] as const,
    list: (kind: FeedKind) => ["feed", kind] as const,
    saved: () => ["feed", "saved"] as const,
    community: (slug: string) => ["feed", "community", slug] as const,
    user: (username: string) => ["feed", "user", lower(username)] as const,
    following: () => ["feed", "following"] as const,
  },
  post: {
    all: ["post"] as const,
    detail: (id: string) => ["post", id] as const,
  },
  comments: {
    all: ["comments"] as const,
    list: (postId: string) => ["comments", postId] as const,
  },

  // Not migrated yet (same shapes as the hooks use).
  profile: {
    all: ["profile"] as const,
    detail: (username: string) => ["profile", lower(username)] as const,
  },
  follows: {
    all: ["follows"] as const,
    list: (kind: string, username: string) => ["follows", kind, lower(username)] as const,
  },
  suggestions: () => ["suggestions"] as const,
  notifications: () => ["notifications"] as const,
  unreadCount: () => ["unread-count"] as const,
  privacy: () => ["privacy"] as const,
  conversations: () => ["conversations"] as const,
  unreadMessages: () => ["unread-messages"] as const,
  thread: {
    all: ["thread"] as const,
    detail: (conversationId: string) => ["thread", conversationId] as const,
  },
  communities: {
    all: ["communities"] as const,
    list: (filter: string) => ["communities", filter] as const,
  },
  community: {
    detail: (slug: string) => ["community", slug] as const,
    members: (slug: string) => ["community-members", slug] as const,
  },
  search: {
    posts: (q: string, filters: SearchFilters = NO_FILTERS) =>
      ["search", "posts", q, filters] as const,
    users: (q: string) => ["search", "users", q] as const,
  },
  news: (topic: string) => ["news", topic] as const,
  publicPosts: () => ["public", "posts"] as const,
  publicTrending: () => ["public", "posts", "trending"] as const,
  billing: () => ["billing"] as const,
  securityEvents: () => ["security-events"] as const,
  apiTokens: () => ["api-tokens"] as const,
  insights: () => ["insights"] as const,
  earnings: () => ["earnings"] as const,
  blocks: () => ["blocks"] as const,
  avatarAllowance: () => ["avatar-allowance"] as const,
  push: { status: () => ["push-status"] as const, device: () => ["push-device"] as const },
  admin: {
    reports: (status: string) => ["admin-reports", status] as const,
    errors: () => ["admin-errors"] as const,
    slowInteractions: () => ["admin-slow-interactions"] as const,
  },
};
