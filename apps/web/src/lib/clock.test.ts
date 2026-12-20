import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getClockNow, subscribeClock, useNow } from "./clock";

const START = new Date("2026-01-01T00:00:00.000Z").getTime();

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("clock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    setVisibility("visible");
  });

  afterEach(() => {
    setVisibility("visible");
    vi.useRealTimers();
  });

  it("refreshes the snapshot on subscribe and then every 15 seconds", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeClock(listener);

    expect(getClockNow()).toBe(START);

    vi.advanceTimersByTime(14_999);
    expect(listener).not.toHaveBeenCalled();
    expect(getClockNow()).toBe(START);

    vi.advanceTimersByTime(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getClockNow()).toBe(START + 15_000);

    unsubscribe();
    vi.advanceTimersByTime(30_000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("notifies every subscriber and keeps ticking until the last one leaves", () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = subscribeClock(first);
    const unsubscribeSecond = subscribeClock(second);

    vi.advanceTimersByTime(15_000);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribeFirst();
    vi.advanceTimersByTime(15_000);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    unsubscribeSecond();
    vi.advanceTimersByTime(15_000);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("pauses while the document is hidden and ticks immediately on return", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeClock(listener);

    setVisibility("hidden");
    vi.advanceTimersByTime(60_000);
    expect(listener).not.toHaveBeenCalled();
    expect(getClockNow()).toBe(START);

    setVisibility("visible");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getClockNow()).toBe(START + 60_000);

    vi.advanceTimersByTime(15_000);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(getClockNow()).toBe(START + 75_000);

    unsubscribe();
  });

  it("exposes the ticking snapshot through useNow", () => {
    const { result, unmount } = renderHook(() => useNow());

    expect(result.current).toBe(START);

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(result.current).toBe(START + 15_000);

    unmount();
  });
});
