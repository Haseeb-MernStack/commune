import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  FollowListItemDTO,
  NotificationDTO,
  Page,
  PostDTO,
  PrivacyDTO,
  ProfileDTO,
  SelfUser,
  SuggestedPersonDTO,
  UpdatePrivacyInput,
  UpdateProfileInput,
} from "@commune/shared";
import { queryKeys, queryPolicy } from "../lib/queryKeys";
import { plainPageQuery, postWindow, type PostPageParam } from "../lib/postWindow";
import { api, ApiError, withQuery } from "../lib/api";
import { createPollingBackoff } from "../lib/pollingBackoff";
import { useAuth } from "../store/auth";

const unreadCountBackoff = createPollingBackoff<{ count: number }>({
  baseMs: 30_000,
  maxMs: 180_000,
  connectedMs: 180_000,
  fingerprint: (data) => data?.count,
});

export function useProfile(username: string) {
  return useQuery({
    queryKey: ["profile", username.toLowerCase()],
    ...queryPolicy.profile,
    queryFn: ({ signal }) => api<ProfileDTO>(`/users/${encodeURIComponent(username)}`, { signal }),
  });
}

export function useUserPosts(username: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.feed.user(username),
    ...queryPolicy.feed,
    ...postWindow,
    queryFn: ({ pageParam, signal }: { pageParam: PostPageParam; signal: AbortSignal }) =>
      api<Page<PostDTO>>(
        withQuery(`/users/${encodeURIComponent(username)}/posts`, plainPageQuery(pageParam)),
        { signal },
      ),
  });
}

export type FollowListKind = "followers" | "following";
type FollowLists = InfiniteData<Page<FollowListItemDTO>>;

/** A page at a time of the people who follow a user, or whom they follow. */
export function useFollowList(username: string, kind: FollowListKind, enabled = true) {
  return useInfiniteQuery({
    enabled,
    // A private list answers 403; asking again will not change that.
    retry: (count, err) => !(err instanceof ApiError && err.status === 403) && count < 2,
    queryKey: ["follows", kind, username.toLowerCase()],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<FollowListItemDTO>>(
        withQuery(`/users/${encodeURIComponent(username)}/${kind}`, { cursor: pageParam }),
        { signal },
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Flips the Follow / Following button for one person in every loaded list. */
function flipInLists(qc: ReturnType<typeof useQueryClient>, username: string) {
  const lower = username.toLowerCase();
  qc.setQueriesData<FollowLists>(
    { queryKey: ["follows"] },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((p) =>
            p.username.toLowerCase() === lower ? { ...p, followedByMe: !p.followedByMe } : p,
          ),
        })),
      },
  );
}

/** Up to five people to follow. The API keeps its answer for a minute, so a short stale time is enough. */
export function useSuggestions(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.suggestions(),
    queryFn: ({ signal }) => api<{ items: SuggestedPersonDTO[] }>("/users/suggestions", { signal }),
    enabled,
    ...queryPolicy.suggestions,
    select: (data) => data.items,
  });
}

export function useToggleFollow(username: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { failureTitle: `Could not update your follow for @${username}` },
    mutationFn: () =>
      api<ProfileDTO>(`/users/${encodeURIComponent(username)}/follow`, { method: "POST" }),
    // Lists react at once; if the request fails they go back to what they showed.
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["follows"] });
      const before = qc.getQueriesData<FollowLists>({ queryKey: ["follows"] });
      flipInLists(qc, username);
      return { before };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.before.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSuccess: (profile) => {
      qc.setQueryData(["profile", username.toLowerCase()], profile);
      // Someone you now follow leaves "Who to follow" at once; the refetch below fills the gap.
      if (profile.followedByMe) {
        qc.setQueryData<{ items: SuggestedPersonDTO[] }>(
          queryKeys.suggestions(),
          (old) => old && { items: old.items.filter((p) => p.id !== profile.id) },
        );
      }
      void qc.invalidateQueries({ queryKey: queryKeys.suggestions() });
      // Counts on other profiles (and on yours) changed too.
      void qc.invalidateQueries({ queryKey: ["profile"] });
      // The "Following" feed changes whenever the follow list changes.
      void qc.invalidateQueries({ queryKey: queryKeys.feed.following() });
    },
  });
}

/** Updates the signed-in user's bio and/or avatar. */
export function useUpdateProfile() {
  const qc = useQueryClient();
  const { setUser } = useAuth();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) =>
      api<SelfUser>("/users/me", { method: "PATCH", body: input }),
    onSuccess: (user) => {
      setUser(user);
      void qc.invalidateQueries({ queryKey: ["profile"] });
      // Avatars appear on posts and comments, so refresh those too.
      void qc.invalidateQueries({ queryKey: queryKeys.feed.all });
      void qc.invalidateQueries({ queryKey: queryKeys.post.all });
      void qc.invalidateQueries({ queryKey: queryKeys.comments.all });
    },
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    ...queryPolicy.notifications,
    queryFn: ({ signal }) => api<NotificationDTO[]>("/notifications", { signal }),
  });
}

/** Polls starting at 30 seconds while the tab is open, backing off when idle and rarely while live updates are connected. */
export function useUnreadCount(enabled: boolean) {
  return useQuery({
    queryKey: ["unread-count"],
    queryFn: ({ signal }) => api<{ count: number }>("/notifications/unread-count", { signal }),
    enabled,
    ...queryPolicy.realtime,
    refetchInterval: unreadCountBackoff.interval,
    refetchOnReconnect: "always",
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/notifications/read", { method: "POST" }),
    // Only the badge is refreshed, so the page keeps showing which items were new.
    onSuccess: () => {
      unreadCountBackoff.reset();
      return qc.invalidateQueries({ queryKey: ["unread-count"] });
    },
  });
}

/** The signed-in person's privacy choices (Settings). */
export function usePrivacy() {
  return useQuery({
    queryKey: ["privacy"],
    ...queryPolicy.privacy,
    queryFn: ({ signal }) => api<PrivacyDTO>("/users/me/privacy", { signal }),
  });
}

export function useUpdatePrivacy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdatePrivacyInput) =>
      api<PrivacyDTO>("/users/me/privacy", { method: "PATCH", body: input }),
    onSuccess: (privacy) => {
      qc.setQueryData(["privacy"], privacy);
      // Nothing about your own profile changes for you, but other people's cached view of it might.
      void qc.invalidateQueries({ queryKey: ["profile"] });
    },
  });
}
