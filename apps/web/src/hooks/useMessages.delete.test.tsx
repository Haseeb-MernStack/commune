import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { MessageDTO } from "@commune/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useClearChat, useDeleteMessage, type ThreadPage } from "./useMessages";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", () => ({ api: h.api, withQuery: (p: string) => p }));

const msg = (id: string): MessageDTO => ({
  id,
  conversationId: "c1",
  senderId: "u1",
  text: id,
  createdAt: "2026-01-01T00:00:01.000Z",
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup<T>(hook: () => T) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  qc.setQueryData<ThreadPage>(["thread", "c1"], {
    items: [msg("m1"), msg("m2")],
    nextCursor: "older",
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const utils = renderHook(hook, { wrapper });
  const ids = () => qc.getQueryData<ThreadPage>(["thread", "c1"])?.items.map((m) => m.id);
  return { qc, ...utils, ids };
}

describe("delete message and clear chat", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("redacts the message at once, then restores it when delete fails", async () => {
    const { result, ids, qc } = setup(() => useDeleteMessage("c1"));
    const request = deferred<void>();
    h.api.mockImplementationOnce(() => request.promise);
    let done: Promise<void>;
    act(() => {
      done = result.current.mutateAsync("m1");
    });
    await waitFor(() => {
      expect(ids()).toEqual(["m1", "m2"]);
      expect(qc.getQueryData<ThreadPage>(["thread", "c1"])?.items[0]).toMatchObject({
        id: "m1",
        text: "",
        deletedAt: expect.any(String),
      });
    });
    expect(h.api).toHaveBeenCalledWith("/messages/c1/m1", { method: "DELETE" });
    // A message arrives while the delete is still pending.
    act(() => {
      qc.setQueryData<ThreadPage>(["thread", "c1"], (old) =>
        old ? { ...old, items: [...old.items, msg("m3")] } : old,
      );
    });
    await act(async () => {
      request.reject(new Error("Network down"));
      await expect(done).rejects.toThrow("Network down");
    });
    await waitFor(() => {
      expect(ids()).toEqual(["m1", "m2", "m3"]);
      expect(qc.getQueryData<ThreadPage>(["thread", "c1"])?.items[0]?.text).toBe("m1");
    });
  });

  it("empties the chat at once and keeps it empty when clear succeeds", async () => {
    const { result, ids, qc } = setup(() => useClearChat("c1"));
    const request = deferred<void>();
    h.api.mockImplementationOnce(() => request.promise);
    let done: Promise<void>;
    act(() => {
      done = result.current.mutateAsync();
    });
    await waitFor(() => expect(ids()).toEqual([]));
    expect(qc.getQueryData<ThreadPage>(["thread", "c1"])?.nextCursor).toBeNull();
    expect(h.api).toHaveBeenCalledWith("/messages/c1", { method: "DELETE" });
    await act(async () => {
      request.resolve(undefined);
      await done;
    });
    expect(ids()).toEqual([]);
  });
});
