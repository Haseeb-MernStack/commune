import { afterEach, describe, expect, it, vi } from "vitest";

// A known guest: api.ts then does not start a session restore request when it is loaded.
vi.hoisted(() => localStorage.setItem("commune_session", "0"));
import { QueryClient } from "@tanstack/react-query";
import { api } from "./api";

afterEach(() => vi.unstubAllGlobals());

/** A fetch that never answers on its own, and rejects like the browser when its signal aborts. */
function hangingFetch() {
  const calls: { signal?: AbortSignal | null }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: { signal?: AbortSignal | null }) => {
      calls.push({ signal: init?.signal });
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      });
    }),
  );
  return calls;
}

describe("api() and abort signals", () => {
  it("hands the signal to fetch and rejects with an AbortError when it is aborted", async () => {
    const calls = hangingFetch();
    const controller = new AbortController();
    const pending = api("/search/posts?q=react", { signal: controller.signal });
    await Promise.resolve();
    expect(calls[0]?.signal).toBe(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not retry or turn an abort into an ApiError", async () => {
    hangingFetch();
    const controller = new AbortController();
    const pending = api("/posts/1", { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e: unknown) => e);
    expect((error as Error).name).toBe("AbortError");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("sends no signal when none is given (writes are never cancelled)", async () => {
    const calls: { signal?: AbortSignal | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: { signal?: AbortSignal | null }) => {
        calls.push({ signal: init?.signal });
        return Promise.resolve(new Response("{}", { status: 200 }));
      }),
    );
    await api("/posts", { method: "POST", body: { content: "hi" } });
    expect(calls[0]?.signal).toBeUndefined();
  });
});

describe("React Query cancellation", () => {
  it("cancels the earlier search request when its query is cancelled", async () => {
    const calls = hangingFetch();
    const qc = new QueryClient();
    const key = ["search", "posts", "rea"];
    const run = qc.fetchQuery({
      queryKey: key,
      queryFn: ({ signal }) => api("/search/posts?q=rea", { signal }),
      retry: false,
    });
    await Promise.resolve();
    await qc.cancelQueries({ queryKey: key });
    await expect(run).rejects.toBeDefined();
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});
