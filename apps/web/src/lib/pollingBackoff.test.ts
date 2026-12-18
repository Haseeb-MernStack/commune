import { onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPollingBackoff, type PollingQueryLike } from "./pollingBackoff";

function makeQuery<T>(data: T, dataUpdatedAt: number, queryHash = "q1"): PollingQueryLike<T> {
  return {
    queryHash,
    state: {
      data,
      dataUpdatedAt,
    } as PollingQueryLike<T>["state"],
  };
}

describe("createPollingBackoff", () => {
  beforeEach(() => {
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("grows from baseMs up to maxMs on consecutive unchanged polls and ignores duplicate renders", () => {
    const backoff = createPollingBackoff<{ count: number }>({
      baseMs: 4_000,
      maxMs: 20_000,
      connectedMs: 60_000,
      fingerprint: (d) => d?.count,
      isConnected: () => false,
    });

    // Baseline poll
    expect(backoff.interval(makeQuery({ count: 1 }, 100))).toBe(4_000);
    // Repeated render with same dataUpdatedAt does not advance backoff
    expect(backoff.interval(makeQuery({ count: 1 }, 100))).toBe(4_000);

    // Unchanged polls: 4s -> 8s -> 16s -> capped at 20s -> stays 20s
    expect(backoff.interval(makeQuery({ count: 1 }, 200))).toBe(8_000);
    expect(backoff.interval(makeQuery({ count: 1 }, 300))).toBe(16_000);
    expect(backoff.interval(makeQuery({ count: 1 }, 400))).toBe(20_000);
    expect(backoff.interval(makeQuery({ count: 1 }, 500))).toBe(20_000);
  });

  it("resets to baseMs when new data arrives, on explicit reset(), and when tab becomes visible", () => {
    const backoff = createPollingBackoff<{ count: number }>({
      baseMs: 4_000,
      maxMs: 60_000,
      connectedMs: 60_000,
      fingerprint: (d) => d?.count,
      isConnected: () => false,
    });

    expect(backoff.interval(makeQuery({ count: 0 }, 100))).toBe(4_000);
    expect(backoff.interval(makeQuery({ count: 0 }, 200))).toBe(8_000);
    expect(backoff.interval(makeQuery({ count: 0 }, 300))).toBe(16_000);

    // New data resets immediately
    expect(backoff.interval(makeQuery({ count: 1 }, 400))).toBe(4_000);

    // Grow again, then reset via user action
    expect(backoff.interval(makeQuery({ count: 1 }, 500))).toBe(8_000);
    backoff.reset();
    expect(backoff.interval(makeQuery({ count: 1 }, 500))).toBe(4_000);

    // Grow again, then simulate tab becoming visible
    expect(backoff.interval(makeQuery({ count: 1 }, 600))).toBe(8_000);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(backoff.interval(makeQuery({ count: 1 }, 600))).toBe(4_000);
  });

  it("tracks separate query hashes independently", () => {
    const backoff = createPollingBackoff<string>({
      baseMs: 4_000,
      maxMs: 60_000,
      connectedMs: 60_000,
      isConnected: () => false,
    });

    expect(backoff.interval(makeQuery("a", 100, "c1"))).toBe(4_000);
    expect(backoff.interval(makeQuery("a", 200, "c1"))).toBe(8_000);

    // Switching to another conversation starts fresh at baseMs
    expect(backoff.interval(makeQuery("b", 300, "c2"))).toBe(4_000);
  });

  it("returns connectedMs when realtime is connected and pauses when offline", () => {
    let connected = false;
    const backoff = createPollingBackoff<number>({
      baseMs: 4_000,
      maxMs: 60_000,
      connectedMs: 60_000,
      isConnected: () => connected,
    });

    expect(backoff.interval(makeQuery(1, 100))).toBe(4_000);
    expect(backoff.interval(makeQuery(1, 200))).toBe(8_000);

    onlineManager.setOnline(false);
    expect(backoff.interval(makeQuery(1, 200))).toBe(false);

    onlineManager.setOnline(true);
    expect(backoff.interval(makeQuery(1, 200))).toBe(4_000);

    connected = true;
    expect(backoff.interval(makeQuery(1, 300))).toBe(60_000);
  });
});
