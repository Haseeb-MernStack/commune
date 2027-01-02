import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryPolicy } from "../lib/queryKeys";
import { useCommunities } from "./useCommunities";
import { useConversations } from "./useMessages";
import { useNews } from "./useNews";
import { useNotifications, useProfile, useUpdateProfile } from "./useSocial";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  setUser: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: h.api,
  withQuery: (path: string) => path,
  ApiError: class ApiError extends Error {
    status = 500;
  },
}));

vi.mock("../store/auth", () => ({
  useAuth: () => ({ user: null, setUser: h.setUser }),
}));

vi.mock("../store/realtime", () => ({
  useRealtime: () => ({ connected: false }),
}));

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 15 * 60_000,
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}

function makeWrapper(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("queryPolicy", () => {
  beforeEach(() => {
    h.api.mockReset();
    h.setUser.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("skips refetch on remount within staleTime and refetches after staleTime expires", async () => {
    h.api.mockResolvedValue({ id: "u1", username: "alice" });
    const qc = makeClient();
    const wrapper = makeWrapper(qc);

    const first = renderHook(() => useProfile("alice"), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    expect(h.api).toHaveBeenCalledTimes(1);
    first.unmount();

    // Within 5-minute profile staleTime: remount makes zero requests.
    vi.advanceTimersByTime(queryPolicy.profile.staleTime - 10_000);
    const second = renderHook(() => useProfile("alice"), { wrapper });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    expect(h.api).toHaveBeenCalledTimes(1);
    second.unmount();

    // Past 5-minute staleTime: remount refetches.
    vi.advanceTimersByTime(20_000);
    const third = renderHook(() => useProfile("alice"), { wrapper });
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(2));
    third.unmount();
  });

  it("caches communities for 2 minutes and news for 10 minutes", async () => {
    h.api.mockResolvedValue([]);
    const qc = makeClient();
    const wrapper = makeWrapper(qc);

    const comm1 = renderHook(() => useCommunities({}), { wrapper });
    await waitFor(() => expect(comm1.result.current.isSuccess).toBe(true));
    comm1.unmount();

    const news1 = renderHook(() => useNews("top"), { wrapper });
    await waitFor(() => expect(news1.result.current.isSuccess).toBe(true));
    news1.unmount();
    expect(h.api).toHaveBeenCalledTimes(2);

    // At 90s both are still fresh.
    vi.advanceTimersByTime(90_000);
    const comm2 = renderHook(() => useCommunities({}), { wrapper });
    const news2 = renderHook(() => useNews("top"), { wrapper });
    await waitFor(() => {
      expect(comm2.result.current.isSuccess).toBe(true);
      expect(news2.result.current.isSuccess).toBe(true);
    });
    expect(h.api).toHaveBeenCalledTimes(2);
    comm2.unmount();
    news2.unmount();

    // At 3 minutes, communities (2m) refetches while news (10m) stays cached.
    vi.advanceTimersByTime(90_000);
    const comm3 = renderHook(() => useCommunities({}), { wrapper });
    const news3 = renderHook(() => useNews("top"), { wrapper });
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(3));
    expect(h.api).toHaveBeenLastCalledWith("/communities", expect.any(Object));
    comm3.unmount();
    news3.unmount();
  });

  it("refetches immediately on mutation invalidation regardless of staleTime", async () => {
    h.api.mockResolvedValue({ id: "u1", username: "alice", bio: "old" });
    const qc = makeClient();
    const wrapper = makeWrapper(qc);

    const { result } = renderHook(
      () => ({ profile: useProfile("alice"), update: useUpdateProfile() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.profile.isSuccess).toBe(true));
    expect(h.api).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    h.api.mockResolvedValue({ id: "u1", username: "alice", bio: "new" });
    await act(async () => {
      await result.current.update.mutateAsync({ bio: "new" });
    });

    // PATCH + invalidated profile refetch.
    await waitFor(() => {
      expect(h.api).toHaveBeenCalledTimes(3);
      expect(result.current.profile.data).toMatchObject({ bio: "new" });
    });
  });

  it("keeps staleTime 0 for realtime-backed notifications and conversations", async () => {
    h.api.mockResolvedValue([]);
    const qc = makeClient();
    const wrapper = makeWrapper(qc);

    const n1 = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(n1.result.current.isSuccess).toBe(true));
    n1.unmount();

    const n2 = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(2));
    n2.unmount();

    const c1 = renderHook(() => useConversations(), { wrapper });
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(3));
    c1.unmount();

    const c2 = renderHook(() => useConversations(), { wrapper });
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(4));
    c2.unmount();
  });
});
