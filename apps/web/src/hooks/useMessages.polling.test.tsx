import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useThread } from "./useMessages";
import { useUnreadCount } from "./useSocial";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  connected: false,
}));

vi.mock("../lib/api", () => ({ api: h.api, withQuery: (p: string) => p }));
vi.mock("../lib/realtime", () => ({
  isRealtimeConnected: () => h.connected,
}));
vi.mock("../store/auth", () => ({
  useAuth: () => ({ user: { id: "u1" } }),
}));

function makeWrapper(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("polling backoff in useThread and useUnreadCount", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.api.mockReset();
    h.connected = false;
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
    vi.useRealTimers();
  });

  it("grows the interval on unchanged polls and resets when new data arrives", async () => {
    const emptyPage = { items: [], nextCursor: null };
    h.api.mockResolvedValue(emptyPage);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderHook(() => useThread("c1"), { wrapper: makeWrapper(qc) });

    // Initial fetch
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.api).toHaveBeenCalledTimes(1);

    // 1st poll after 4s (returns same data -> next interval grows to 8s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(h.api).toHaveBeenCalledTimes(2);

    // After another 4s (total 8s), should NOT have polled yet because interval backed off to 8s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(h.api).toHaveBeenCalledTimes(2);

    // After remaining 4s (8s since 1st poll), 2nd poll runs with new data -> resets to 4s
    const updatedPage = {
      items: [
        {
          id: "m1",
          conversationId: "c1",
          senderId: "u2",
          text: "hi",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      nextCursor: null,
    };
    h.api.mockResolvedValue(updatedPage);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(h.api).toHaveBeenCalledTimes(3);

    // Because new data arrived, the interval reset to 4s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(h.api).toHaveBeenCalledTimes(4);
  });

  it("pauses polling while offline and refetches once when back online", async () => {
    h.api.mockResolvedValue({ notifications: 2, messages: 1 });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    });
    renderHook(() => useUnreadCount(true), { wrapper: makeWrapper(qc) });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.api).toHaveBeenCalledTimes(1);

    // Go offline and advance well past the 30s polling interval
    await act(async () => {
      onlineManager.setOnline(false);
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(h.api).toHaveBeenCalledTimes(1);

    // Come back online -> refetches once
    await act(async () => {
      onlineManager.setOnline(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.api).toHaveBeenCalledTimes(2);
  });
});
