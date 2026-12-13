import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCreatePost } from "./usePosts";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", () => ({ api: h.api, withQuery: (p: string) => p }));

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(onSent?: (input: { content: string }) => void) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  qc.setQueryData(["feed", "all"], { pages: [], pageParams: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, ...renderHook(() => useCreatePost(onSent), { wrapper }) };
}

describe("useCreatePost", () => {
  beforeEach(() => {
    h.api.mockReset();
  });

  it("runs the sent callback after the caller unmounts", async () => {
    const request = deferred();
    h.api.mockReturnValue(request.promise);
    const onSent = vi.fn();
    const { qc, result, unmount } = setup(onSent);

    act(() => result.current.mutate({ content: "hello" }));
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(1));
    unmount();

    await act(async () => request.resolve({ id: "p1" }));

    await waitFor(() => expect(onSent).toHaveBeenCalledWith({ content: "hello" }));
    expect(qc.getQueryState(["feed", "all"])?.isInvalidated).toBe(true);
  });

  it("still reports a failure to a caller that is still mounted", async () => {
    const request = deferred();
    h.api.mockReturnValue(request.promise);
    const onSent = vi.fn();
    const { result } = setup(onSent);

    act(() => result.current.mutate({ content: "hello" }));
    await waitFor(() => expect(h.api).toHaveBeenCalledTimes(1));
    await act(async () => request.reject(new Error("Network down")));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Network down");
    expect(onSent).not.toHaveBeenCalled();
  });
});
