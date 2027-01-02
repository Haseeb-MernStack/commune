import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConversationDTO, MessageDTO, MessagePage } from "@commune/shared";
import { api } from "../lib/api";
import { createPollingBackoff } from "../lib/pollingBackoff";
import { queryKeys, queryPolicy } from "../lib/queryKeys";
import { useAuth } from "../store/auth";
import { resetBadgeCountsBackoff, useBadgeCounts } from "./useBadgeCounts";
import { deletedMessageAt } from "../lib/realtime";

export type ThreadPage = MessagePage & { conversation?: ConversationDTO };

const conversationsBackoff = createPollingBackoff<ConversationDTO[]>({
  baseMs: 15_000,
  maxMs: 120_000,
  connectedMs: 120_000,
  fingerprint: (data) =>
    data
      ?.map((c) => `${c.id}:${c.unread}:${c.lastMessage?.createdAt ?? ""}:${c.seenByOther}`)
      .join("|") ?? "",
});

const threadBackoff = createPollingBackoff<ThreadPage>({
  baseMs: 4_000,
  maxMs: 60_000,
  connectedMs: 60_000,
  fingerprint: (page) =>
    page
      ? `${page.items.length}:${page.items[page.items.length - 1]?.id ?? ""}:${page.conversation?.seenByOther ?? ""}`
      : "",
});

export function useConversations(enabled = true) {
  return useQuery({
    queryKey: ["conversations"],
    queryFn: ({ signal }) => api<ConversationDTO[]>("/messages", { signal }),
    enabled,
    ...queryPolicy.conversations,
    // The live connection delivers changes; polling is only a safety net while it is up.
    refetchInterval: conversationsBackoff.interval,
    refetchOnReconnect: "always",
  });
}

/** The message badge, read from the shared badge-counts query. */
export function useUnreadMessages(enabled: boolean) {
  const query = useBadgeCounts(enabled);
  return { ...query, data: query.data ? { count: query.data.messages } : undefined };
}

/** The newest page of a conversation: live through the socket, backing off from 4 seconds without it. */
export function useThread(id: string | undefined) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["thread", id],
    enabled: Boolean(id),
    queryFn: async ({ signal }) => {
      const page = await api<ThreadPage>(`/messages/${id}`, { signal });
      // Opening a thread marks it read on the server, so refresh the badges when it mattered.
      if ((page.conversation?.unread ?? 0) > 0) {
        void qc.invalidateQueries({ queryKey: queryKeys.badgeCounts() });
        void qc.invalidateQueries({ queryKey: ["conversations"] });
      }
      return page;
    },
    refetchInterval: threadBackoff.interval,
    refetchIntervalInBackground: false,
    refetchOnReconnect: "always",
    ...queryPolicy.realtime,
  });
}

export function loadOlder(id: string, cursor: string) {
  return api<MessagePage>(`/messages/${id}?cursor=${encodeURIComponent(cursor)}`);
}

export function catchUpMessages(id: string, after: string) {
  return api<ThreadPage>(`/messages/${id}?after=${encodeURIComponent(after)}`);
}

/** Ids of messages that are still being sent start with this. */
export const PENDING_PREFIX = "tmp-";

/**
 * Merges incoming catch-up messages into an existing thread list without duplicates,
 * keeping saved messages in chronological order and optimistic pending messages at the end.
 */
export function mergeMessages(existing: MessageDTO[], incoming: MessageDTO[]): MessageDTO[] {
  if (incoming.length === 0) return existing;

  const savedById = new Map<string, MessageDTO>();
  const pending: MessageDTO[] = [];

  for (const m of existing) {
    if (m.id.startsWith(PENDING_PREFIX)) pending.push(m);
    else if (!savedById.has(m.id)) savedById.set(m.id, m);
  }
  for (const m of incoming) {
    if (m.id.startsWith(PENDING_PREFIX)) continue;
    const existingMessage = savedById.get(m.id);
    if (!existingMessage || (m.deletedAt && !existingMessage.deletedAt)) savedById.set(m.id, m);
  }

  const saved = [...savedById.values()].sort((a, b) => {
    const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) return timeDiff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return [...saved, ...pending];
}

/**
 * Sending shows the message at once ("optimistic"), then swaps in the saved one. If sending
 * fails the temporary message is removed and the error is shown, so nothing is silently lost.
 */
export function useSendMessage(id: string) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const key = ["thread", id];
  return useMutation({
    mutationFn: (text: string) =>
      api<MessageDTO>(`/messages/${id}`, { method: "POST", body: { text } }),
    onMutate: async (text) => {
      await qc.cancelQueries({ queryKey: key });
      const tempId = `${PENDING_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const temp: MessageDTO = {
        id: tempId,
        conversationId: id,
        senderId: user?.id ?? "",
        text,
        createdAt: new Date().toISOString(),
      };
      qc.setQueryData<ThreadPage>(key, (old) =>
        old
          ? {
              ...old,
              items: [...old.items, temp],
              conversation: old.conversation && { ...old.conversation, seenByOther: false },
            }
          : old,
      );
      return { tempId };
    },
    onSuccess: (saved, _text, ctx) => {
      threadBackoff.reset();
      conversationsBackoff.reset();
      qc.setQueryData<ThreadPage>(key, (old) => {
        if (!old) return old;
        // The live event may already have delivered the saved message; then just drop the temp one.
        const already = old.items.some((m) => m.id === saved.id);
        const items = already
          ? old.items.filter((m) => m.id !== ctx?.tempId)
          : old.items.map((m) => (m.id === ctx?.tempId ? saved : m));
        return { ...old, items };
      });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (_err, _text, ctx) => {
      qc.setQueryData<ThreadPage>(key, (old) =>
        old ? { ...old, items: old.items.filter((m) => m.id !== ctx?.tempId) } : old,
      );
    },
  });
}

/** Marks a conversation read (sent when a message arrives while the person is looking at it). */
export function useMarkRead(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>(`/messages/${id}/read`, { method: "POST" }),
    onSuccess: () => {
      resetBadgeCountsBackoff();
      conversationsBackoff.reset();
      void qc.invalidateQueries({ queryKey: queryKeys.badgeCounts() });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}

export function useStartChat(username: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) =>
      api<{ conversationId: string; message: MessageDTO }>(
        `/messages/with/${encodeURIComponent(username)}`,
        {
          method: "POST",
          body: { text },
        },
      ),
    onSuccess: () => {
      conversationsBackoff.reset();
      void qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}

/** Deletes my own message for everyone. Redacts it at once, restores it if the request fails. */
export function useDeleteMessage(id: string) {
  const qc = useQueryClient();
  const key = ["thread", id];
  return useMutation({
    mutationFn: (messageId: string) =>
      api<void>(`/messages/${id}/${messageId}`, { method: "DELETE" }),
    onMutate: async (messageId) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<ThreadPage>(key);
      const previousMessage = previous?.items.find((m) => m.id === messageId);
      qc.setQueryData<ThreadPage>(key, (old) =>
        old
          ? {
              ...old,
              items: old.items.map((m) =>
                m.id === messageId ? { ...m, text: "", deletedAt: new Date().toISOString() } : m,
              ),
            }
          : old,
      );
      return { previousMessage };
    },
    onError: (_err, _messageId, ctx) => {
      if (ctx?.previousMessage) {
        const previousMessage = ctx.previousMessage;
        const deletedAt = deletedMessageAt(id, previousMessage.id);
        const restored = deletedAt ? { ...previousMessage, text: "", deletedAt } : previousMessage;
        qc.setQueryData<ThreadPage>(key, (old) =>
          old
            ? {
                ...old,
                items: old.items.some((m) => m.id === restored.id)
                  ? old.items.map((m) => (m.id === restored.id ? restored : m))
                  : mergeMessages(old.items, [restored]),
              }
            : old,
        );
      }
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
    },
    onSuccess: () => {
      conversationsBackoff.reset();
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      void qc.invalidateQueries({ queryKey: queryKeys.badgeCounts() });
    },
  });
}

/** Clears this chat from my view only. Empties it at once, puts it back if the request fails. */
export function useClearChat(id: string) {
  const qc = useQueryClient();
  const key = ["thread", id];
  return useMutation({
    mutationFn: () => api<void>(`/messages/${id}`, { method: "DELETE" }),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<ThreadPage>(key);
      qc.setQueryData<ThreadPage>(key, (old) =>
        old
          ? {
              ...old,
              items: [],
              nextCursor: null,
              conversation: old.conversation && {
                ...old.conversation,
                lastMessage: null,
                unread: 0,
              },
            }
          : old,
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      // Put back the cleared messages, keeping anything that arrived meanwhile.
      const previous = ctx?.previous;
      if (!previous) return;
      qc.setQueryData<ThreadPage>(key, (old) =>
        old
          ? {
              ...old,
              items: mergeMessages(
                old.items,
                previous.items.map((m) => {
                  const deletedAt = deletedMessageAt(id, m.id);
                  return deletedAt ? { ...m, text: "", deletedAt } : m;
                }),
              ),
              nextCursor: previous.nextCursor,
              conversation:
                old.conversation && previous.conversation
                  ? {
                      ...old.conversation,
                      lastMessage: previous.conversation.lastMessage,
                      unread: previous.conversation.unread,
                    }
                  : (previous.conversation ?? old.conversation),
            }
          : previous,
      );
    },
    onSuccess: () => {
      conversationsBackoff.reset();
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      void qc.invalidateQueries({ queryKey: queryKeys.badgeCounts() });
    },
  });
}
