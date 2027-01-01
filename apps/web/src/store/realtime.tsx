import { useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ConversationDTO, MessageDTO } from "@commune/shared";
import {
  PENDING_PREFIX,
  catchUpMessages,
  mergeMessages,
  type ThreadPage,
} from "../hooks/useMessages";
import { isRealtimeConnected, realtimeEnabled, startRealtime, stopRealtime } from "../lib/realtime";
import { isViewingConversation, playSound } from "../lib/sound";
import { showToast } from "../lib/toast";
import { useAuth } from "./auth";

const CATCH_UP_CAP = 100;

/** Adds a message to a loaded conversation unless it is already there (own sends arrive twice). */
export function appendUnique(page: ThreadPage, message: MessageDTO): ThreadPage {
  if (page.items.some((m) => m.id === message.id)) return page;
  return { ...page, items: [...page.items, message] };
}

/** Redacts a deleted message while retaining its position in the conversation. */
export function redactMessage(page: ThreadPage, messageId: string, deletedAt: string): ThreadPage {
  return {
    ...page,
    items: page.items.map((m) => (m.id === messageId ? { ...m, text: "", deletedAt } : m)),
  };
}

/**
 * Connects the live service while someone is signed in and keeps the data on screen up to date:
 * new messages appear instantly, "seen" ticks over, badges refresh, notifications arrive.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const userId = user?.id;

  useEffect(() => {
    if (!realtimeEnabled || !userId) return;

    // Tracks the newest message id known to have a complete boundary per conversation, so HTTP
    // sends made while offline do not advance the cursor past missed peer messages.
    const syncedCursor = new Map<string, string>();
    const deletedAtById = new Map<string, string>();
    const unsubscribeCache = qc.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      const key = event.query.queryKey;
      if (key[0] !== "thread" || typeof key[1] !== "string" || !isRealtimeConnected()) return;
      const data = event.query.state.data as ThreadPage | undefined;
      const lastSaved = [...(data?.items ?? [])]
        .reverse()
        .find((m) => !m.id.startsWith(PENDING_PREFIX));
      if (lastSaved) syncedCursor.set(key[1], lastSaved.id);
    });

    startRealtime({
      onMessage: ({ message }) => {
        if (!message.id.startsWith(PENDING_PREFIX)) {
          syncedCursor.set(message.conversationId, message.id);
        }
        qc.setQueryData<ThreadPage>(["thread", message.conversationId], (old) => {
          if (!old) return old;
          const next = appendUnique(old, message);
          // A new message from me means the other person has not seen it yet.
          if (message.senderId === userId && old.conversation) {
            return { ...next, conversation: { ...old.conversation, seenByOther: false } };
          }
          return next;
        });
        void qc.invalidateQueries({ queryKey: ["conversations"] });
        if (message.senderId !== userId) {
          void qc.invalidateQueries({ queryKey: ["badge-counts"] });
          // A chime for someone else's message, unless you are already reading that conversation.
          if (!isViewingConversation(message.conversationId)) {
            playSound("message");
            // A banner too, so it is seen on any page. Only while the tab is on screen: when it
            // is hidden, the push notification and the tab title take over.
            if (document.visibilityState === "visible") {
              const from = qc
                .getQueryData<ConversationDTO[]>(["conversations"])
                ?.find((c) => c.id === message.conversationId)?.other.username;
              showToast({
                title: from ? `@${from}` : "New message",
                body: message.text.slice(0, 120),
                to: `/messages/${message.conversationId}`,
              });
            }
          }
        }
      },
      onRead: ({ conversationId }) => {
        qc.setQueryData<ThreadPage>(["thread", conversationId], (old) =>
          old?.conversation
            ? { ...old, conversation: { ...old.conversation, seenByOther: true } }
            : old,
        );
        void qc.invalidateQueries({ queryKey: ["conversations"] });
      },
      onDeleted: async ({ conversationId, messageId, deletedAt }) => {
        deletedAtById.set(messageId, deletedAt);
        // Cancel a fetch that started before the deletion, so its older answer
        // cannot restore its original text.
        await qc.cancelQueries({ queryKey: ["thread", conversationId] });
        qc.setQueryData<ThreadPage>(["thread", conversationId], (old) =>
          old ? redactMessage(old, messageId, deletedAt) : old,
        );
        void qc.invalidateQueries({ queryKey: ["thread", conversationId] });
        void qc.invalidateQueries({ queryKey: ["conversations"] });
        void qc.invalidateQueries({ queryKey: ["badge-counts"] });
      },
      onNotification: () => {
        if (
          !(document.visibilityState === "visible" && window.location.pathname === "/notifications")
        ) {
          playSound("notification");
        }
        void qc.invalidateQueries({ queryKey: ["notifications"] });
        void qc.invalidateQueries({ queryKey: ["badge-counts"] });
      },
      onResync: () => {
        // Recover missed messages precisely for each cached thread via ?after=<lastId>.
        const threadQueries = qc.getQueryCache().findAll({ queryKey: ["thread"] });
        for (const query of threadQueries) {
          const convoId = query.queryKey[1];
          if (typeof convoId !== "string") continue;
          const afterId = syncedCursor.get(convoId);
          if (!afterId) {
            void qc.invalidateQueries({ queryKey: ["thread", convoId] });
            continue;
          }
          void catchUpMessages(convoId, afterId)
            .then((page) => {
              const lastFetched = page.items[page.items.length - 1];
              if (lastFetched) syncedCursor.set(convoId, lastFetched.id);
              qc.setQueryData<ThreadPage>(["thread", convoId], (old) => {
                if (!old) return old;
                const fresh = page.items.map((m) => {
                  const deletedAt = deletedAtById.get(m.id);
                  return deletedAt ? { ...m, text: "", deletedAt } : m;
                });
                const items = fresh.length > 0 ? mergeMessages(old.items, fresh) : old.items;
                return {
                  ...old,
                  items,
                  ...(page.conversation ? { conversation: page.conversation } : {}),
                };
              });
              if (page.items.length >= CATCH_UP_CAP) {
                void qc.invalidateQueries({ queryKey: ["thread", convoId] });
              }
            })
            .catch(() => {
              void qc.invalidateQueries({ queryKey: ["thread", convoId] });
            });
        }
        for (const key of ["conversations", "badge-counts", "notifications"]) {
          void qc.invalidateQueries({ queryKey: [key] });
        }
      },
    });
    return () => {
      unsubscribeCache();
      stopRealtime();
    };
  }, [userId, qc]);

  return <>{children}</>;
}
