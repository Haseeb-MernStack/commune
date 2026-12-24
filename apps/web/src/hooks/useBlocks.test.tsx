import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { BlockedUserDTO } from "@commune/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBlocks, useRemoveBlock, useSetBlock } from "./useBlocks";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", () => ({ api: h.api }));

const INVALIDATED_KEYS = [
  "blocks",
  "feed",
  "profile",
  "post",
  "comments",
  "search",
  "notifications",
  "unread-count",
  "conversations",
  "follows",
];

function setup() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, invalidateSpy, wrapper };
}

describe("useBlocks", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads the current user's blocked and muted list", async () => {
    const blocked: BlockedUserDTO[] = [
      {
        id: "u1",
        username: "ada",
        kind: "block",
        createdAt: "2026-01-01T00:00:00.000Z",
        avatarUrl: null,
      },
    ];
    h.api.mockResolvedValueOnce(blocked);
    const { wrapper } = setup();
    const { result } = renderHook(() => useBlocks(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(h.api).toHaveBeenCalledWith("/users/me/blocks", {
      signal: expect.any(AbortSignal),
    });
    expect(result.current.data).toEqual(blocked);
  });
});

describe("useSetBlock", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("puts the block kind with an encoded username and invalidates affected queries", async () => {
    h.api.mockResolvedValueOnce(undefined);
    const { invalidateSpy, wrapper } = setup();
    const { result } = renderHook(() => useSetBlock(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ username: "ada/test", kind: "mute" });
    });

    expect(h.api).toHaveBeenCalledWith("/users/ada%2Ftest/block", {
      method: "PUT",
      body: { kind: "mute" },
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(INVALIDATED_KEYS.length);
    for (const key of INVALIDATED_KEYS) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });

  it("does not invalidate queries when blocking fails", async () => {
    h.api.mockRejectedValueOnce(new Error("Forbidden"));
    const { invalidateSpy, wrapper } = setup();
    const { result } = renderHook(() => useSetBlock(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ username: "ada", kind: "block" })).rejects.toThrow(
        "Forbidden",
      );
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});

describe("useRemoveBlock", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("deletes the block with an encoded username and invalidates affected queries", async () => {
    h.api.mockResolvedValueOnce(undefined);
    const { invalidateSpy, wrapper } = setup();
    const { result } = renderHook(() => useRemoveBlock(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync("ada/test");
    });

    expect(h.api).toHaveBeenCalledWith("/users/ada%2Ftest/block", {
      method: "DELETE",
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(INVALIDATED_KEYS.length);
    for (const key of INVALIDATED_KEYS) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });

  it("does not invalidate queries when unblocking fails", async () => {
    h.api.mockRejectedValueOnce(new Error("Server error"));
    const { invalidateSpy, wrapper } = setup();
    const { result } = renderHook(() => useRemoveBlock(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync("ada")).rejects.toThrow("Server error");
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});
