import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAnalytics, resetAnalyticsForTest } from "./analytics";

const TOKEN = "ab".repeat(16);

afterEach(() => {
  resetAnalyticsForTest();
  document.head.querySelectorAll("script[data-cf-beacon]").forEach((s) => s.remove());
  vi.useRealTimers();
});

describe("loadAnalytics", () => {
  it("does nothing outside production", () => {
    expect(loadAnalytics(TOKEN, false)).toBe(false);
  });

  it("does nothing without a valid token", () => {
    expect(loadAnalytics(undefined, true)).toBe(false);
    expect(loadAnalytics("not-a-token", true)).toBe(false);
  });

  it("adds the Cloudflare beacon once in production", () => {
    vi.useFakeTimers();
    expect(loadAnalytics(TOKEN, true)).toBe(true);
    expect(loadAnalytics(TOKEN, true)).toBe(false);
    vi.runAllTimers();
    const scripts = document.head.querySelectorAll("script[data-cf-beacon]");
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.getAttribute("src")).toBe(
      "https://static.cloudflareinsights.com/beacon.min.js",
    );
    expect(scripts[0]?.getAttribute("data-cf-beacon")).toBe(JSON.stringify({ token: TOKEN }));
  });
});
