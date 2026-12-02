import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// badge.ts keeps the count and the base title in module variables, so load a fresh copy for each test.
type BadgeModule = typeof import("./badge");
let badge: BadgeModule;

type BadgeNavigator = {
  setAppBadge?: (n?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

beforeEach(async () => {
  vi.resetModules();
  document.title = "Home · Commune";
  badge = await import("./badge");
});

afterEach(() => {
  const nav = navigator as unknown as BadgeNavigator;
  delete nav.setAppBadge;
  delete nav.clearAppBadge;
  document.title = "";
  vi.restoreAllMocks();
});

describe("setBadgeCount", () => {
  // [count, expected tab title]
  it.each([
    [1, "(1) Home · Commune"],
    [3, "(3) Home · Commune"],
    [99, "(99) Home · Commune"],
    [100, "(99+) Home · Commune"],
    [12345, "(99+) Home · Commune"],
    [3.9, "(3) Home · Commune"],
    [0.5, "Home · Commune"],
    [0, "Home · Commune"],
    [-1, "Home · Commune"],
    [-0.5, "Home · Commune"],
    [Number.NaN, "Home · Commune"],
    [Number.POSITIVE_INFINITY, "Home · Commune"],
    [Number.NEGATIVE_INFINITY, "Home · Commune"],
  ])("count %d gives the title %j", (count, title) => {
    badge.setBadgeCount(count);
    expect(document.title).toBe(title);
  });

  it("puts the count in front of the base title", () => {
    badge.setBaseTitle("Messages · Commune");
    badge.setBadgeCount(3);
    expect(document.title).toBe("(3) Messages · Commune");
  });

  it("clears the count from the title when it goes back to 0", () => {
    badge.setBaseTitle("Messages · Commune");
    badge.setBadgeCount(3);
    badge.setBadgeCount(0);
    expect(document.title).toBe("Messages · Commune");
  });

  it("replaces the old count instead of stacking prefixes", () => {
    badge.setBadgeCount(3);
    badge.setBadgeCount(5);
    expect(document.title).toBe("(5) Home · Commune");
  });

  it("uses the title the page had when the module loaded as the base title", () => {
    badge.setBadgeCount(2);
    expect(document.title).toBe("(2) Home · Commune");
    badge.setBadgeCount(0);
    expect(document.title).toBe("Home · Commune");
  });

  it("does not touch the title when the count has not changed", () => {
    badge.setBadgeCount(3);
    document.title = "changed by someone else";
    badge.setBadgeCount(3);
    expect(document.title).toBe("changed by someone else");
  });

  it("treats an invalid count the same as 0 once the count is already 0", () => {
    document.title = "untouched";
    badge.setBadgeCount(Number.NaN);
    expect(document.title).toBe("untouched");
  });

  describe("app icon badge", () => {
    it("sets the app badge to the count", () => {
      const nav = navigator as unknown as BadgeNavigator;
      nav.setAppBadge = vi.fn(() => Promise.resolve());
      nav.clearAppBadge = vi.fn(() => Promise.resolve());
      badge.setBadgeCount(4);
      expect(nav.setAppBadge).toHaveBeenCalledWith(4);
      expect(nav.clearAppBadge).not.toHaveBeenCalled();
    });

    it("clears the app badge when the count goes back to 0", () => {
      const nav = navigator as unknown as BadgeNavigator;
      nav.setAppBadge = vi.fn(() => Promise.resolve());
      nav.clearAppBadge = vi.fn(() => Promise.resolve());
      badge.setBadgeCount(4);
      badge.setBadgeCount(0);
      expect(nav.clearAppBadge).toHaveBeenCalledTimes(1);
    });

    it("rounds a fractional count down before it reaches the app badge", () => {
      const nav = navigator as unknown as BadgeNavigator;
      nav.setAppBadge = vi.fn(() => Promise.resolve());
      badge.setBadgeCount(2.7);
      expect(nav.setAppBadge).toHaveBeenCalledWith(2);
    });

    it("still updates the title when the app badge API is missing", () => {
      expect(() => badge.setBadgeCount(2)).not.toThrow();
      expect(document.title).toBe("(2) Home · Commune");
    });

    it("still updates the title when the app badge call throws", () => {
      const nav = navigator as unknown as BadgeNavigator;
      nav.setAppBadge = vi.fn(() => {
        throw new Error("not allowed");
      });
      expect(() => badge.setBadgeCount(2)).not.toThrow();
      expect(document.title).toBe("(2) Home · Commune");
    });

    it("handles a rejected app badge promise so it is not left unhandled", () => {
      const nav = navigator as unknown as BadgeNavigator;
      const rejected = Promise.reject(new Error("denied"));
      const catchSpy = vi.spyOn(rejected, "catch");
      nav.setAppBadge = vi.fn(() => rejected);
      badge.setBadgeCount(2);
      expect(catchSpy).toHaveBeenCalledTimes(1);
      expect(document.title).toBe("(2) Home · Commune");
    });
  });
});

describe("setBaseTitle", () => {
  it("sets the document title when there is no count", () => {
    badge.setBaseTitle("Settings · Commune");
    expect(document.title).toBe("Settings · Commune");
  });

  it("keeps the count when the base title changes", () => {
    badge.setBadgeCount(3);
    badge.setBaseTitle("Settings · Commune");
    expect(document.title).toBe("(3) Settings · Commune");
  });

  it("keeps the 99+ prefix when the base title changes", () => {
    badge.setBadgeCount(150);
    badge.setBaseTitle("Settings · Commune");
    expect(document.title).toBe("(99+) Settings · Commune");
  });

  it("uses the new base title when the count is cleared afterwards", () => {
    badge.setBadgeCount(3);
    badge.setBaseTitle("Settings · Commune");
    badge.setBadgeCount(0);
    expect(document.title).toBe("Settings · Commune");
  });

  it("accepts an empty title", () => {
    badge.setBaseTitle("");
    expect(document.title).toBe("");
    badge.setBadgeCount(2);
    // jsdom trims the trailing space of the title.
    expect(document.title).toBe("(2)");
  });
});
