import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMarkRead, useUnreadMessages } from "./useMessages";
import { useMarkAllRead, useUnreadCount } from "./useSocial";

const h = vi.hoisted(() => ({
  api: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: h.api,
  withQuery: (path: string) => path,
  ApiError: class ApiError extends Error {},
}));
vi.mock("../lib/realtime", () => ({
  isRealtimeConnected: () => false,
}));
vi.mock("../store/auth", () => ({
  useAuth: () => ({ user: { id: "u1", username: "me" } }),
}));

function makeWrapper(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("badge counts", () => {
  beforeEach(() => {
    h.api.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("feeds both badges from one request and refreshes after marking as read", async () => {
    let counts = { notifications: 1, messages: 1 };
    const calls: string[] = [];
    h.api.mockImplementation(async (path: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (path === "/me/counts") return { ...counts };
      return undefined;
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { result } = renderHook(
      () => ({
        notifications: useUnreadCount(true),
        messages: useUnreadMessages(true),
        markAllRead: useMarkAllRead(),
        markRead: useMarkRead("c1"),
      }),
      { wrapper: makeWrapper(qc) },
    );

    await waitFor(() => {
      expect(result.current.notifications.data).toEqual({ count: 1 });
      expect(result.current.messages.data).toEqual({ count: 1 });
    });
    // Both badge hooks share one query, so mounting them made one request.
    expect(calls).toEqual(["GET /me/counts"]);

    counts = { notifications: 0, messages: 1 };
    await act(async () => {
      result.current.markAllRead.mutate();
    });
    await waitFor(() => {
      expect(result.current.notifications.data).toEqual({ count: 0 });
      expect(result.current.messages.data).toEqual({ count: 1 });
    });

    counts = { notifications: 0, messages: 0 };
    await act(async () => {
      result.current.markRead.mutate();
    });
    await waitFor(() => {
      expect(result.current.messages.data).toEqual({ count: 0 });
    });
    expect(result.current.notifications.data).toEqual({ count: 0 });
    expect(calls).toEqual([
      "GET /me/counts",
      "POST /notifications/read",
      "GET /me/counts",
      "POST /messages/c1/read",
      "GET /me/counts",
    ]);
  });
});
