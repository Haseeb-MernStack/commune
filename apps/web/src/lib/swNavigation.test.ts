import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

// Tests run from apps/web (the workspace folder), where vitest.config.ts lives.
const source = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");

type Listener = (event: Record<string, unknown>) => void;

function loadWorker(navigationPreload: unknown = { enable: vi.fn(async () => {}) }) {
  const listeners: Record<string, Listener[]> = {};
  const html = { ok: true, headers: { get: () => "text/html" }, clone: () => html };
  const fetchMock = vi.fn(async () => html);
  const cache = { put: vi.fn(async () => {}), match: vi.fn(async () => undefined) };
  const self = {
    location: { origin: "https://commune.test" },
    addEventListener: (type: string, fn: Listener) => {
      (listeners[type] ??= []).push(fn);
    },
    registration: { navigationPreload },
    clients: { claim: vi.fn(async () => {}) },
  };
  vm.runInNewContext(source, {
    self,
    caches: { open: async () => cache, keys: async () => [], match: async () => undefined },
    fetch: fetchMock,
    Response: { error: () => "error" },
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Error,
  });
  return { listeners, fetchMock, html };
}

function navigate(listeners: Record<string, Listener[]>, preloadResponse?: Promise<unknown>) {
  let answer: Promise<unknown> | undefined;
  const event = {
    request: { method: "GET", mode: "navigate", url: "https://commune.test/explore" },
    preloadResponse,
    respondWith: (p: Promise<unknown>) => {
      answer = p;
    },
  };
  for (const fn of listeners["fetch"] ?? []) fn(event);
  return answer;
}

describe("service worker navigation preload", () => {
  it("enables navigation preload on activate", async () => {
    const enable = vi.fn(async () => {});
    const { listeners } = loadWorker({ enable });
    let done: Promise<unknown> | undefined;
    for (const fn of listeners["activate"] ?? []) {
      fn({
        waitUntil: (p: Promise<unknown>) => {
          done = p;
        },
      });
    }
    await done;
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it("still activates when navigation preload is not supported", async () => {
    const { listeners } = loadWorker(undefined);
    let done: Promise<unknown> | undefined;
    for (const fn of listeners["activate"] ?? []) {
      fn({
        waitUntil: (p: Promise<unknown>) => {
          done = p;
        },
      });
    }
    await expect(done).resolves.toBeUndefined();
  });

  it("answers a page request with the preloaded response and does not fetch again", async () => {
    const { listeners, fetchMock, html } = loadWorker();
    const answer = navigate(listeners, Promise.resolve(html));
    await expect(answer).resolves.toBe(html);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the page itself when the browser did not preload it", async () => {
    const { listeners, fetchMock, html } = loadWorker();
    await expect(navigate(listeners, Promise.resolve(undefined))).resolves.toBe(html);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(navigate(listeners, undefined)).resolves.toBe(html);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
