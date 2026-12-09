import { useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ConversationDTO, MessageDTO } from "@commune/shared";
import {
  PENDING_PREFIX,
  catchUpMessages,
  mergeMessages,
  type ThreadPage,
} from "../hooks/useMessages";
import { realtimeEnabled, recordCatchUpMetric, startRealtime, stopRealtime } from "../lib/realtime";
import { isViewingConversation, playSound } from "../lib/sound";
import { showToast } from "../lib/toast";
import { useAuth } from "./auth";

/** Adds a message to a loaded conversation unless it is already there (own sends arrive twice). */
export function appendUnique(page: ThreadPage, message: MessageDTO): ThreadPage {
  if (page.items.some((m) => m.id === message.id)) return page;
  return { ...page, items: [...page.items, message] };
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

    startRealtime({
      onMessage: ({ message }) => {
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
          void qc.invalidateQueries({ queryKey: ["unread-messages"] });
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
      onNotification: () => {
        if (
          !(document.visibilityState === "visible" && window.location.pathname === "/notifications")
        ) {
          playSound("notification");
        }
        void qc.invalidateQueries({ queryKey: ["notifications"] });
        void qc.invalidateQueries({ queryKey: ["unread-count"] });
      },
      onResync: () => {
        // Recover missed messages precisely for each cached thread via ?after=<lastId>.
        const threadQueries = qc.getQueryCache().findAll({ queryKey: ["thread"] });
        for (const query of threadQueries) {
          const convoId = query.queryKey[1];
          if (typeof convoId !== "string") continue;
          const data = query.state.data as ThreadPage | undefined;
          const lastSaved = [...(data?.items ?? [])]
            .reverse()
            .find((m) => !m.id.startsWith(PENDING_PREFIX));
          if (!lastSaved) {
            void qc.invalidateQueries({ queryKey: ["thread", convoId] });
            continue;
          }
          void catchUpMessages(convoId, lastSaved.id)
            .then((page) => {
              recordCatchUpMetric(page.items.length);
              if (page.items.length === 0) return;
              qc.setQueryData<ThreadPage>(["thread", convoId], (old) =>
                old ? { ...old, items: mergeMessages(old.items, page.items) } : old,
              );
            })
            .catch(() => {
              void qc.invalidateQueries({ queryKey: ["thread", convoId] });
            });
        }
        for (const key of ["conversations", "unread-messages", "notifications", "unread-count"]) {
          void qc.invalidateQueries({ queryKey: [key] });
        }
      },
    });
    return () => stopRealtime();
  }, [userId, qc]);

  return <>{children}</>;
}
