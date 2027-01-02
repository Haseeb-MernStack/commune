import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CommunityDTO,
  CommunityMemberDTO,
  CreateCommunityInput,
  Page,
  PostDTO,
} from "@commune/shared";
import { queryKeys, queryPolicy } from "../lib/queryKeys";
import { plainPageQuery, postWindow, type PostPageParam } from "../lib/postWindow";
import { api, withQuery } from "../lib/api";

export function useCommunities(filter: { q?: string; mine?: boolean }) {
  return useQuery({
    queryKey: ["communities", filter],
    ...queryPolicy.communities,
    queryFn: ({ signal }) =>
      api<CommunityDTO[]>(
        withQuery("/communities", { q: filter.q, mine: filter.mine ? "1" : undefined }),
        { signal },
      ),
  });
}

export function useCommunity(slug: string) {
  return useQuery({
    queryKey: ["community", slug],
    ...queryPolicy.communities,
    queryFn: ({ signal }) => api<CommunityDTO>(`/communities/${slug}`, { signal }),
  });
}

export function useCommunityPosts(slug: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.feed.community(slug),
    ...queryPolicy.feed,
    ...postWindow,
    queryFn: ({ pageParam, signal }: { pageParam: PostPageParam; signal: AbortSignal }) =>
      api<Page<PostDTO>>(withQuery(`/communities/${slug}/posts`, plainPageQuery(pageParam)), {
        signal,
      }),
  });
}

export function useCreateCommunity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCommunityInput) =>
      api<CommunityDTO>("/communities", { method: "POST", body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["communities"] }),
  });
}

export function useMembership(slug: string) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["community", slug] });
    void qc.invalidateQueries({ queryKey: ["communities"] });
  };
  const join = useMutation({
    mutationFn: () => api<void>(`/communities/${slug}/join`, { method: "POST" }),
    onSuccess: refresh,
  });
  const leave = useMutation({
    mutationFn: () => api<void>(`/communities/${slug}/join`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  return { join, leave };
}

export function useCommunityMembers(slug: string) {
  return useInfiniteQuery({
    queryKey: ["community-members", slug],
    ...queryPolicy.communities,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<Page<CommunityMemberDTO>>(
        withQuery(`/communities/${slug}/members`, { cursor: pageParam }),
        { signal },
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
