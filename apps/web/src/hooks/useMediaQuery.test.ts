import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMediaQuery } from "./useMediaQuery";

describe("useMediaQuery", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it("reads the initial match value synchronously and reacts to change events", () => {
    let matches = true;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const addEventListener = vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === "change") listeners.add(cb);
    });
    const removeEventListener = vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === "change") listeners.delete(cb);
    });

    window.matchMedia = vi.fn(
      (query: string) =>
        ({
          get matches() {
            return matches;
          },
          media: query,
          addEventListener,
          removeEventListener,
        }) as unknown as MediaQueryList,
    );

    const { result, unmount } = renderHook(() => useMediaQuery("(min-width: 1100px)"));
    expect(result.current).toBe(true);
    expect(addEventListener).toHaveBeenCalledTimes(1);

    act(() => {
      matches = false;
      for (const cb of listeners) {
        cb({ matches: false, media: "(min-width: 1100px)" } as MediaQueryListEvent);
      }
    });
    expect(result.current).toBe(false);

    unmount();
    expect(removeEventListener).toHaveBeenCalledTimes(1);
  });

  it("returns false and cleans up legacy addListener subscriptions cleanly", () => {
    let matches = false;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const addListener = vi.fn((cb: (event: MediaQueryListEvent) => void) => listeners.add(cb));
    const removeListener = vi.fn((cb: (event: MediaQueryListEvent) => void) =>
      listeners.delete(cb),
    );

    window.matchMedia = vi.fn(
      (query: string) =>
        ({
          get matches() {
            return matches;
          },
          media: query,
          addListener,
          removeListener,
        }) as unknown as MediaQueryList,
    );

    const { result, unmount } = renderHook(() => useMediaQuery("(min-width: 1100px)"));
    expect(result.current).toBe(false);

    act(() => {
      matches = true;
      for (const cb of listeners) cb({} as MediaQueryListEvent);
    });
    expect(result.current).toBe(true);

    unmount();
    expect(removeListener).toHaveBeenCalledTimes(1);
  });
});
