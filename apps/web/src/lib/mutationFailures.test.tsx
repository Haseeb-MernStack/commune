import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { createMutationCache } from "./mutationFailures";
import { dismissToast, useToasts } from "./toast";

function setup(
  meta: { failureTitle?: string; silent?: boolean },
  mutationFn: () => Promise<string>,
) {
  const client: QueryClient = new QueryClient({
    mutationCache: createMutationCache(() => client),
    defaultOptions: { mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => ({ mutation: useMutation({ meta, mutationFn }), toasts: useToasts() }), {
    wrapper,
  });
}

describe("shared failure banner", () => {
  let online = true;

  beforeEach(() => {
    online = true;
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "onLine");
    vi.restoreAllMocks();
    // The toast list is module state shared by every test.
    const { result } = renderHook(() => useToasts());
    act(() => result.current.forEach((t) => dismissToast(t.id)));
  });

  it("shows the action's title, our own wording and a Retry button", async () => {
    const fn = vi.fn().mockRejectedValue(new ApiError(500, "Mongo said E11000 at shard 3"));
    const { result } = setup({ failureTitle: "Could not update your like" }, fn);

    act(() => result.current.mutation.mutate());

    await waitFor(() => expect(result.current.toasts).toHaveLength(1));
    const toast = result.current.toasts[0]!;
    expect(toast.title).toBe("Could not update your like");
    expect(toast.body).toBe("Check your connection and try again.");
    expect(toast.body).not.toContain("E11000");
    expect(toast.action?.label).toBe("Retry");
  });

  it("Retry runs the same action once", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("ok");
    const { result } = setup({ failureTitle: "Could not update your like" }, fn);

    act(() => result.current.mutation.mutate());
    await waitFor(() => expect(result.current.toasts).toHaveLength(1));

    act(() => result.current.toasts[0]!.action!.onClick());

    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    expect(
      result.current.toasts.filter((t) => t.title === "Could not update your like"),
    ).toHaveLength(1);
  });

  it("still explains a 401, 400 or 422, without a Retry that would fail the same way", async () => {
    const cases: [number, RegExp][] = [
      [401, /Sign in again/],
      [400, /could not be done/],
      [422, /could not be done/],
    ];
    for (const [status, body] of cases) {
      const { result, unmount } = setup(
        { failureTitle: `Could not update your like (${status})` },
        vi.fn().mockRejectedValue(new ApiError(status, "server text")),
      );
      act(() => result.current.mutation.mutate());
      await waitFor(() =>
        expect(result.current.toasts.some((t) => t.title.endsWith(`(${status})`))).toBe(true),
      );
      const toast = result.current.toasts.find((t) => t.title.endsWith(`(${status})`))!;
      expect(toast.body).toMatch(body);
      expect(toast.body).not.toContain("server text");
      expect(toast.action).toBeUndefined();
      unmount();
    }
  });

  it("stays silent when asked to, and for mutations without a title", async () => {
    const silent = setup(
      { failureTitle: "Could not update your like", silent: true },
      vi.fn().mockRejectedValue(new Error("x")),
    );
    act(() => silent.result.current.mutation.mutate());
    await waitFor(() => expect(silent.result.current.mutation.isError).toBe(true));

    const untitled = setup({}, vi.fn().mockRejectedValue(new Error("x")));
    act(() => untitled.result.current.mutation.mutate());
    await waitFor(() => expect(untitled.result.current.mutation.isError).toBe(true));

    expect(untitled.result.current.toasts).toHaveLength(0);
  });

  it("keeps one banner per post, so a second failed like does not hide the first one's Retry", async () => {
    const { result } = setup(
      { failureTitle: "Could not update your like" },
      vi.fn().mockRejectedValue(new Error("offline")),
    );
    act(() => result.current.mutation.mutate("post-a" as never));
    await waitFor(() => expect(result.current.toasts).toHaveLength(1));
    act(() => result.current.mutation.mutate("post-b" as never));
    await waitFor(() => expect(result.current.toasts).toHaveLength(2));
    expect(result.current.toasts.every((t) => t.action?.label === "Retry")).toBe(true);
  });

  it("asks to slow down on a rate limit", async () => {
    const { result } = setup(
      { failureTitle: "Could not update your follow" },
      vi.fn().mockRejectedValue(new ApiError(429, "Too many requests")),
    );
    act(() => result.current.mutation.mutate());
    await waitFor(() => expect(result.current.toasts).toHaveLength(1));
    expect(result.current.toasts[0]!.body).toBe("Slow down for a moment, then try again.");
  });

  it("explains being offline and offers no Retry", async () => {
    online = false;
    const { result } = setup(
      { failureTitle: "Could not update your like" },
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    act(() => result.current.mutation.mutate());
    await waitFor(() => expect(result.current.toasts).toHaveLength(1));
    expect(result.current.toasts[0]!.body).toMatch(/offline/);
    expect(result.current.toasts[0]!.action).toBeUndefined();
  });

  it("shows one banner when the same action fails twice quickly", async () => {
    const { result } = setup(
      { failureTitle: "Could not update your like" },
      vi.fn().mockRejectedValue(new Error("offline")),
    );
    act(() => result.current.mutation.mutate());
    await waitFor(() => expect(result.current.toasts).toHaveLength(1));
    act(() => result.current.mutation.mutate());
    await waitFor(() => expect(result.current.mutation.failureCount).toBeGreaterThan(0));
    await act(async () => {});

    expect(result.current.toasts).toHaveLength(1);
  });
});
