import { afterEach, describe, expect, it, vi } from "vitest";

import { clearLinkToken, readLinkToken } from "./linkToken";

// index.html stores the token under this key before the app loads.
const KEY = "commune_link_token";

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("readLinkToken", () => {
  it("returns the stored token", () => {
    window.sessionStorage.setItem(KEY, "abc123");
    expect(readLinkToken()).toBe("abc123");
  });

  it("prefers the stored token over the fallback", () => {
    window.sessionStorage.setItem(KEY, "stored");
    expect(readLinkToken("from-query")).toBe("stored");
  });

  // [stored value, fallback argument, expected result]
  it.each([
    [null, undefined, ""],
    [null, "from-query", "from-query"],
    ["", "from-query", "from-query"],
    ["", undefined, ""],
  ])("with stored %j and fallback %j returns %j", (stored, fallback, expected) => {
    if (stored !== null) window.sessionStorage.setItem(KEY, stored);
    expect(readLinkToken(fallback)).toBe(expected);
  });

  it("returns the fallback when storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage blocked");
    });
    expect(readLinkToken("from-query")).toBe("from-query");
    expect(readLinkToken()).toBe("");
  });

  it("returns the token as it was stored, without changing it", () => {
    window.sessionStorage.setItem(KEY, " a b+c/d=%20 ");
    expect(readLinkToken()).toBe(" a b+c/d=%20 ");
  });

  it("does not read the token from localStorage", () => {
    window.localStorage.setItem(KEY, "wrong-place");
    try {
      expect(readLinkToken("fallback")).toBe("fallback");
    } finally {
      window.localStorage.removeItem(KEY);
    }
  });

  it("keeps the token after reading it", () => {
    window.sessionStorage.setItem(KEY, "abc123");
    readLinkToken();
    expect(window.sessionStorage.getItem(KEY)).toBe("abc123");
  });
});

describe("clearLinkToken", () => {
  it("removes the stored token", () => {
    window.sessionStorage.setItem(KEY, "abc123");
    clearLinkToken();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(readLinkToken("fallback")).toBe("fallback");
  });

  it("does nothing when there is no token", () => {
    expect(() => clearLinkToken()).not.toThrow();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it("leaves other stored values alone", () => {
    window.sessionStorage.setItem(KEY, "abc123");
    window.sessionStorage.setItem("other", "keep");
    clearLinkToken();
    expect(window.sessionStorage.getItem("other")).toBe("keep");
  });

  it("does not throw when storage cannot be used", () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("Storage blocked");
    });
    expect(() => clearLinkToken()).not.toThrow();
  });
});
