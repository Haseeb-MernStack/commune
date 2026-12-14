import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_PREFIX, clearDraft, readDraft, writeDraft } from "./draft";

const alice = "u-alice";

describe("drafts", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps one draft per account under the draft prefix", () => {
    writeDraft(alice, "hello");
    expect(localStorage.getItem(`${DRAFT_PREFIX}${alice}`)).toBe("hello");
    expect(readDraft("u-bob")).toBe("");
  });

  it("removes the key instead of storing empty text", () => {
    writeDraft(alice, "hello");
    writeDraft(alice, "   ");
    expect(readDraft(alice)).toBe("");
    expect(localStorage.getItem(`${DRAFT_PREFIX}${alice}`)).toBeNull();
  });

  it("stores nothing for a signed-out visitor", () => {
    writeDraft(undefined, "hello");
    expect(localStorage.length).toBe(0);
    expect(readDraft(undefined)).toBe("");
  });

  it("clears the draft", () => {
    writeDraft(alice, "hello");
    clearDraft(alice);
    expect(readDraft(alice)).toBe("");
  });

  it("keeps working when storage throws", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      expect(readDraft(alice)).toBe("");
      expect(() => writeDraft(alice, "hello")).not.toThrow();
      expect(() => clearDraft(alice)).not.toThrow();
      expect(setItem).toHaveBeenCalled();
      expect(removeItem).toHaveBeenCalled();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
      removeItem.mockRestore();
    }
  });
});
