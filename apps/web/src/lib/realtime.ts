import { useSyncExternalStore } from "react";
import type { Socket } from "socket.io-client";
import type {
  MessageNewEvent,
  MessageReadEvent,
  MessageDeletedEvent,
  PresenceEvent,
  ServerRestartEvent,
  TypingEvent,
} from "@commune/shared";
import { getAccessToken, tryRefresh } from "./api";

/**
 * Live connection to the realtime (Socket.IO) service.
 *
 * Sending and saving still go through the normal API; this connection only delivers events
 * (new messages, "seen", typing, who is online, notifications). If it is not configured or drops,
 * the app keeps working by polling, and everything is refetched when the connection returns.
 */
const configured = import.meta.env.VITE_REALTIME_URL?.trim().replace(/\/+$/, "");

/** Vercel cannot host WebSockets, so a realtime URL equal to this site's own address is a setup mistake. */
function pointsAtThisSite(url: string): boolean {
  try {
    return new globalThis.URL(url).origin === window.location.origin;
  } catch {
    return true; // not a valid URL: treat as not configured
  }
}

const URL = configured && !pointsAtThisSite(configured) ? configured : undefined;
export const realtimeEnabled = Boolean(URL);

const TYPING_SHOWN_MS = 4000;
const RECONNECT_NOTICE_MS = 3000;
const RECONNECT_DELAY_MS = 1000;

// ---- A tiny store so components can react to connection, typing and presence changes. ----
interface State {
  connected: boolean;
  reconnecting: boolean;
  /** conversation id -> message ids deleted live, kept so older pages cannot bring them back */
  deletedIds: Record<string, string[]>;
  /** Bumps when the connection recovers without replaying missed packets. */
  resyncs: number;
  /** conversation id -> the other person is typing */
  typing: Record<string, boolean>;
  /** user id -> online (only known for people in conversations that are open) */
  presence: Record<string, boolean>;
}
let state: State = {
  connected: false,
  reconnecting: false,
  deletedIds: {},
  resyncs: 0,
  typing: {},
  presence: {},
};
const listeners = new Set<() => void>();
function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useRealtime<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => select(state),
    () => select(state),
  );
}
/** For code that is not a component (for example a query's refetch interval). */
export const isRealtimeConnected = () => state.connected;
export const deletedMessageIds = (conversationId: string) => state.deletedIds[conversationId] ?? [];

// ---- Connection ----
export interface RealtimeHandlers {
  onMessage: (e: MessageNewEvent) => void;
  onDeleted: (e: MessageDeletedEvent) => void;
  onRead: (e: MessageReadEvent) => void;
  onNotification: () => void;
  /** After a reconnect, so anything missed while offline can be refetched. */
  onResync: () => void;
}

let socket: Socket | null = null;
let hasConnectedBefore = false;
const wanted = new Set<string>(); // conversations the screen currently shows
const typingTimers = new Map<string, number>();
let reconnectTimer: number | null = null;
let authFailures = 0;

function scheduleReconnectingNotice() {
  if (!hasConnectedBefore || reconnectTimer !== null) return;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (!state.connected || !navigator.onLine) {
      setState({ connected: false, reconnecting: true });
    }
  }, RECONNECT_NOTICE_MS);
}

function clearReconnectingNotice() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

/** Tells the server whether this tab is on screen, so it can skip push notifications meant for a screen you are already looking at. */
function sendVisibility() {
  socket?.emit("visibility", { visible: document.visibilityState === "visible" });
}

function joinNow(id: string) {
  socket?.emit(
    "conversation:join",
    { conversationId: id },
    (res: { ok: boolean; online?: boolean }) => {
      // The answer says whether the other person is online right now; presence events do the rest.
      void res;
    },
  );
}

async function renewAndReconnect() {
  if (!socket || socket.active) return;
  // Repeated refusals (for example a suspended account) back off instead of hammering.
  authFailures += 1;
  if (authFailures > 3) {
    window.setTimeout(() => {
      authFailures = 0;
    }, 60_000);
    return;
  }
  if (await tryRefresh()) socket.connect();
}

// Bumped on every start and stop, so a connection that finishes loading after a stop (a quick
// sign-out, say) is dropped instead of being opened.
let startToken = 0;

export function startRealtime(handlers: RealtimeHandlers): void {
  if (!URL || socket) return;
  const token = ++startToken;
  // The socket library is only downloaded when a signed-in user needs it, so guests and the
  // first paint never pay for it.
  void import("socket.io-client")
    .then(({ io }) => {
      if (token !== startToken || socket) return;
      connect(io, handlers);
    })
    // If the chunk cannot load (offline), the app simply keeps polling.
    .catch(() => undefined);
}

function onOnline() {
  if (socket?.connected) {
    clearReconnectingNotice();
    setState({ connected: true, reconnecting: false });
  }
}

function connect(io: typeof import("socket.io-client").io, handlers: RealtimeHandlers): void {
  if (!URL) return;
  const s = io(URL, {
    // A function, so every (re)connect uses the newest access token.
    auth: (cb) => cb({ token: getAccessToken() }),
    transports: ["websocket", "polling"],
    reconnectionDelay: RECONNECT_DELAY_MS,
    reconnectionDelayMax: 30_000,
    randomizationFactor: 0.5,
  });
  socket = s;

  s.on("connect", () => {
    authFailures = 0;
    clearReconnectingNotice();
    setState({ connected: true, reconnecting: false });
    // Always reconcile wanted rooms, including after recovery, so chats opened offline join.
    for (const id of wanted) joinNow(id);
    sendVisibility();
    if (hasConnectedBefore) {
      setState({ resyncs: state.resyncs + 1 });
      handlers.onResync();
    }
    hasConnectedBefore = true;
  });
  s.on("disconnect", (reason) => {
    setState({ connected: false, presence: {}, typing: {} });
    scheduleReconnectingNotice();
    // The server ends a connection when its token expires: renew and come back.
    if (reason === "io server disconnect") void renewAndReconnect();
  });
  s.on("connect_error", (err) => {
    setState({ connected: false });
    scheduleReconnectingNotice();
    if (err.message === "unauthorized") void renewAndReconnect();
  });

  // The service is about to restart: wait as long as it says, once, then back off as usual.
  s.on("server:restart", ({ delayMs }: ServerRestartEvent) => {
    s.io.reconnectionDelay(delayMs);
    s.io.once("reconnect_attempt", () => s.io.reconnectionDelay(RECONNECT_DELAY_MS));
  });

  document.addEventListener("visibilitychange", sendVisibility);
  window.addEventListener("offline", scheduleReconnectingNotice);
  window.addEventListener("online", onOnline);

  s.on("message:new", handlers.onMessage);
  s.on("message:read", handlers.onRead);
  s.on("message:deleted", (e: MessageDeletedEvent) => {
    const existing = state.deletedIds[e.conversationId] ?? [];
    if (!existing.includes(e.messageId)) {
      setState({
        deletedIds: { ...state.deletedIds, [e.conversationId]: [...existing, e.messageId] },
      });
    }
    handlers.onDeleted(e);
  });
  s.on("notification:new", handlers.onNotification);
  s.on("typing", (e: TypingEvent) => {
    window.clearTimeout(typingTimers.get(e.conversationId));
    setState({ typing: { ...state.typing, [e.conversationId]: e.typing } });
    if (e.typing) {
      // If the "stopped typing" event is lost, hide the indicator by itself.
      typingTimers.set(
        e.conversationId,
        window.setTimeout(
          () => setState({ typing: { ...state.typing, [e.conversationId]: false } }),
          TYPING_SHOWN_MS,
        ),
      );
    }
  });
  s.on("presence", (e: PresenceEvent) => {
    setState({ presence: { ...state.presence, [e.userId]: e.online } });
  });
}

export function stopRealtime(): void {
  startToken += 1;
  clearReconnectingNotice();
  document.removeEventListener("visibilitychange", sendVisibility);
  window.removeEventListener("offline", scheduleReconnectingNotice);
  window.removeEventListener("online", onOnline);
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
  hasConnectedBefore = false;
  wanted.clear();
  typingTimers.forEach((t) => window.clearTimeout(t));
  typingTimers.clear();
  state = {
    connected: false,
    reconnecting: false,
    deletedIds: {},
    resyncs: 0,
    typing: {},
    presence: {},
  };
  listeners.forEach((l) => l());
}

/** Tells the service this screen is showing a conversation (to receive typing and presence). */
export function joinConversation(id: string): () => void {
  wanted.add(id);
  if (socket?.connected) joinNow(id);
  return () => {
    wanted.delete(id);
    stopTyping(id);
    socket?.emit("conversation:leave", { conversationId: id });
  };
}

// ---- Typing: sent at most every 2.5 seconds, and stopped after 4 seconds without typing. ----
const lastTypingSent = new Map<string, number>();
const stopTimers = new Map<string, number>();

export function noteTyping(id: string): void {
  if (!socket?.connected) return;
  const now = Date.now();
  if (now - (lastTypingSent.get(id) ?? 0) > 2500) {
    socket.emit("typing", { conversationId: id, typing: true });
    lastTypingSent.set(id, now);
  }
  window.clearTimeout(stopTimers.get(id));
  stopTimers.set(
    id,
    window.setTimeout(() => stopTyping(id), 4000),
  );
}

export function stopTyping(id: string): void {
  window.clearTimeout(stopTimers.get(id));
  stopTimers.delete(id);
  if (lastTypingSent.has(id)) {
    lastTypingSent.delete(id);
    socket?.emit("typing", { conversationId: id, typing: false });
  }
}
