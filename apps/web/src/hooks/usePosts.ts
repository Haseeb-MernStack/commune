import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { AuthorDTO, CommentDTO, CreatePostInput, Page, PostDTO } from "@commune/shared";
import { api, withQuery } from "../lib/api";
import { scheduleDelete, undoDelete } from "../lib/pendingDeletes";
import { showToast } from "../lib/toast";

export type FeedType = "all" | "following";

export function useFeed(feed: FeedType = "all") {
  return useInfiniteQuery({
    queryKey: ["feed", feed],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<Page<PostDTO>>(withQuery("/posts", { feed, cursor: pageParam })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

function findPostInFeeds(qc: QueryClient, id: string): PostDTO | undefined {
  for (const [, data] of qc.getQueriesData<InfiniteData<Page<PostDTO>>>({ queryKey: ["feed"] })) {
    const hit = data?.pages.flatMap((p) => p.items).find((p) => p.id === id);
    if (hit) return hit;
  }
  return undefined;
}

/** `pollWhileLocked` re-checks every 2s: after paying, the unlock arrives via a webhook. */
export function usePost(id: string, pollWhileLocked = false) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["post", id],
    // Opening a post you just saw in a feed shows it at once; the fresh copy loads behind it.
    placeholderData: () => findPostInFeeds(qc, id),
    queryFn: () => api<PostDTO>(`/posts/${id}`),
    refetchInterval: (query) => (pollWhileLocked && query.state.data?.locked ? 2000 : false),
  });
}

export function useComments(id: string) {
  return useInfiniteQuery({
    queryKey: ["comments", id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<Page<CommentDTO>>(withQuery(`/posts/${id}/comments`, { cursor: pageParam })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useCreatePost(onSent?: (input: CreatePostInput) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePostInput) => api<PostDTO>("/posts", { method: "POST", body: input }),
    // ["feed"] also covers community feeds, which are keyed ["feed", "community", slug]. The
    // mutation keeps this callback even after the component that started it unmounts, which is why
    // the draft cleanup lives here and not in a per-call callback.
    onSuccess: (_post: PostDTO, input: CreatePostInput) => {
      void qc.invalidateQueries({ queryKey: ["feed"] });
      onSent?.(input);
    },
  });
}

export type FeedData = InfiniteData<Page<PostDTO>>;

/** Applies `change` to one post everywhere it is cached: every feed and the single-post view. */
export function patchPost(qc: QueryClient, id: string, change: (post: PostDTO) => PostDTO) {
  qc.setQueriesData<FeedData>({ queryKey: ["feed"] }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((post) => (post.id === id ? change(post) : post)),
          })),
        }
      : data,
  );
  qc.setQueryData<PostDTO>(["post", id], (post) => (post ? change(post) : post));
}

/**
 * Likes or unlikes at once, then confirms with the server. If the request fails, the post goes
 * back to how it was, so the heart never shows something that did not happen.
 */
export function useToggleLike() {
  const qc = useQueryClient();
  return useMutation({
    meta: { failureTitle: "Could not update your like" },
    mutationFn: (id: string) => api<PostDTO>(`/posts/${id}/like`, { method: "POST" }),
    onMutate: async (id) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: ["feed"] }),
        qc.cancelQueries({ queryKey: ["post", id] }),
      ]);
      const feeds = qc.getQueriesData<FeedData>({ queryKey: ["feed"] });
      const single = qc.getQueryData<PostDTO>(["post", id]);
      patchPost(qc, id, (post) => ({
        ...post,
        likedByMe: !post.likedByMe,
        likeCount: Math.max(0, post.likeCount + (post.likedByMe ? -1 : 1)),
      }));
      return { feeds, single };
    },
    onError: (_error, id, context) => {
      for (const [key, data] of context?.feeds ?? []) qc.setQueryData(key, data);
      if (context?.single) qc.setQueryData(["post", id], context.single);
    },
    onSuccess: (fresh) => {
      // The server's numbers win, without reloading every page of every feed.
      patchPost(qc, fresh.id, (post) => ({
        ...post,
        likedByMe: fresh.likedByMe,
        likeCount: fresh.likeCount,
      }));
    },
  });
}

/** Saves new text for one of your own posts and updates every list that shows it. */
export function useUpdatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, content, imageAlt }: { id: string; content: string; imageAlt?: string }) =>
      api<PostDTO>(`/posts/${id}`, {
        method: "PATCH",
        body: imageAlt === undefined ? { content } : { content, imageAlt },
      }),
    onSuccess: (fresh) =>
      patchPost(qc, fresh.id, (post) => ({
        ...post,
        content: fresh.content,
        imageAlt: fresh.imageAlt,
        editedAt: fresh.editedAt,
      })),
  });
}

/** Pins one of your own posts to the top of your profile, or removes the pin. */
export function usePinPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, pin }: { id: string; pin: boolean }) =>
      api<{ pinned: boolean }>(`/posts/${id}/pin`, { method: pin ? "PUT" : "DELETE" }),
    onSuccess: (_data, { pin }) => {
      void qc.invalidateQueries({ queryKey: ["feed"] });
      showToast({
        title: pin ? "Pinned to your profile" : "Unpinned from your profile",
        body: pin ? "It now shows first on your profile." : "It is back in its normal place.",
      });
    },
    onError: () =>
      showToast({
        title: "Could not change the pin",
        body: "Check your connection and try again.",
      }),
  });
}

export function useDeletePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/posts/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["feed"] }),
  });
}

/**
 * Deletes your own post with a short Undo instead of a confirm dialog: the post is hidden at once
 * and the request is sent only if Undo is not pressed. A failed request brings the post back.
 */
export function useUndoableDeletePost() {
  const qc = useQueryClient();
  return (id: string) => {
    scheduleDelete(
      id,
      async ({ keepalive }) => {
        await api<void>(`/posts/${id}`, { method: "DELETE", keepalive });
        void qc.invalidateQueries({ queryKey: ["feed"] });
      },
      () =>
        showToast({
          title: "Could not delete the post",
          body: "It is back in its place. Try again.",
        }),
    );
    showToast({
      title: "Post deleted",
      body: "You can undo this for a few seconds.",
      action: { label: "Undo", onClick: () => undoDelete(id) },
    });
  };
}

/** Prefix of the local id a comment has while it is being sent. */
export const PENDING_COMMENT_PREFIX = "pending-";

export const isPendingComment = (c: CommentDTO) => c.id.startsWith(PENDING_COMMENT_PREFIX);

type CommentPages = InfiniteData<Page<CommentDTO>>;

/** Rewrites the items of every loaded page of a post's comments. */
const editCommentPages = (
  qc: QueryClient,
  key: unknown[],
  change: (items: CommentDTO[]) => CommentDTO[],
) =>
  qc.setQueryData<CommentPages>(
    key,
    (data) => data && { ...data, pages: data.pages.map((p) => ({ ...p, items: change(p.items) })) },
  );

/**
 * Puts a comment at the end of the last loaded page. Comments are listed oldest first, so a new
 * one belongs last; if later pages are not loaded yet it still reads in the right order, and the
 * refetch after a successful send settles the list anyway.
 */
const appendComment = (qc: QueryClient, key: unknown[], comment: CommentDTO) =>
  qc.setQueryData<CommentPages>(key, (data) => {
    if (!data || data.pages.length === 0) {
      return { pageParams: [undefined], pages: [{ items: [comment], nextCursor: null }] };
    }
    const last = data.pages.length - 1;
    return {
      ...data,
      pages: data.pages.map((p, i) => (i === last ? { ...p, items: [...p.items, comment] } : p)),
    };
  });

const changeCommentCount = (qc: QueryClient, postId: string, by: number) =>
  patchPost(qc, postId, (post) => ({
    ...post,
    commentCount: Math.max(0, post.commentCount + by),
  }));

/**
 * Shows the comment at once, with a pending id, then swaps in the server's copy. If the request
 * fails the comment and the count go back to how they were; the page puts the text back.
 */
export function useAddComment(postId: string, author: AuthorDTO | null) {
  const qc = useQueryClient();
  const key = ["comments", postId];
  return useMutation({
    mutationFn: (content: string) =>
      api<CommentDTO>(`/posts/${postId}/comments`, { method: "POST", body: { content } }),
    onMutate: async (content) => {
      if (!author) return undefined;
      await qc.cancelQueries({ queryKey: key });
      const pending: CommentDTO = {
        id: `${PENDING_COMMENT_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`,
        postId,
        content,
        author,
        createdAt: new Date().toISOString(),
        editedAt: null,
      };
      appendComment(qc, key, pending);
      changeCommentCount(qc, postId, 1);
      return { pendingId: pending.id };
    },
    onError: (_error, _content, context) => {
      if (!context) return;
      editCommentPages(qc, key, (items) => items.filter((c) => c.id !== context.pendingId));
      changeCommentCount(qc, postId, -1);
    },
    onSuccess: (saved, _content, context) => {
      // Replace the pending copy, and never list the saved comment twice.
      editCommentPages(qc, key, (items) => items.filter((c) => c.id !== saved.id));
      if (context) {
        editCommentPages(qc, key, (items) =>
          items.map((c) => (c.id === context.pendingId ? saved : c)),
        );
      } else {
        appendComment(qc, key, saved);
        changeCommentCount(qc, postId, 1);
      }
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["post", postId] });
      void qc.invalidateQueries({ queryKey: ["feed"] });
    },
  });
}

/** Deletes one comment and lowers the post's comment count in every cached list. */
export function useDeleteComment(postId: string) {
  const qc = useQueryClient();
  const key = ["comments", postId];
  return useMutation({
    mutationFn: (id: string) => api<void>(`/comments/${id}`, { method: "DELETE" }),
    onSuccess: (_data, id) => {
      editCommentPages(qc, key, (items) => items.filter((c) => c.id !== id));
      changeCommentCount(qc, postId, -1);
    },
  });
}

// Edits one of your own comments and updates the cached comment list.
export function useEditComment(postId: string) {
  const qc = useQueryClient();
  const key = ["comments", postId];

  return useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      api<CommentDTO>(`/comments/${id}`, {
        method: "PATCH",
        body: { content },
      }),

    onSuccess: (updated) => {
      editCommentPages(qc, key, (items) => items.map((c) => (c.id === updated.id ? updated : c)));
    },
  });
}
