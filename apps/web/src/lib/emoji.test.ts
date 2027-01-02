import { beforeEach, describe, expect, it } from "vitest";
import {
  RECENT_KEY,
  RECENT_MAX,
  insertAtCaret,
  pushRecent,
  readRecent,
  searchEmoji,
  type EmojiData,
} from "./emoji";

const data: EmojiData = {
  categories: [
    {
      id: "a",
      label: "A",
      emoji: [
        { e: "😀", n: "grinning face", k: "grinning" },
        { e: "😂", n: "face with tears of joy", k: "tears joy laugh" },
        { e: "❤️", n: "red heart", k: "red heart love" },
      ],
    },
  ],
};

describe("searchEmoji", () => {
  it("matches names and keywords, all words, in any case", () => {
    expect(searchEmoji(data, "HEART").map((i) => i.e)).toEqual(["❤️"]);
    expect(searchEmoji(data, "laugh").map((i) => i.e)).toEqual(["😂"]);
    expect(searchEmoji(data, "tears joy").map((i) => i.e)).toEqual(["😂"]);
    expect(searchEmoji(data, "red cat")).toEqual([]);
  });

  it("puts names that start with the query first and returns nothing for an empty query", () => {
    expect(searchEmoji(data, "face").map((i) => i.e)).toEqual(["😂", "😀"]);
    expect(searchEmoji(data, "  ")).toEqual([]);
  });
});

describe("insertAtCaret", () => {
  it("inserts at the caret, in the middle of text, and replaces a selection", () => {
    expect(insertAtCaret("hello world", 5, 5, "😀", 100)).toEqual({
      value: "hello😀 world",
      caret: 7,
    });
    expect(insertAtCaret("hello world", 6, 11, "🌍", 100)).toEqual({
      value: "hello 🌍",
      caret: 8,
    });
  });

  it("counts UTF-16 units like the field's maxLength and refuses what does not fit", () => {
    expect("😀".length).toBe(2);
    expect(insertAtCaret("abc", 3, 3, "😀", 5)).not.toBeNull();
    expect(insertAtCaret("abc", 3, 3, "😀", 4)).toBeNull();
    // Replacing a selection frees room.
    expect(insertAtCaret("abcd", 1, 4, "😀", 4)).toEqual({ value: "a😀", caret: 3 });
  });

  it("clamps a caret outside the text", () => {
    expect(insertAtCaret("ab", 9, 12, "x", 10)).toEqual({ value: "abx", caret: 3 });
  });
});

describe("recent emoji", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the newest first without duplicates and at most 24", () => {
    pushRecent("😀");
    pushRecent("😂");
    expect(pushRecent("😀")).toEqual(["😀", "😂"]);
    for (let i = 0; i < 40; i++) pushRecent(String.fromCodePoint(0x1f600 + i));
    expect(readRecent()).toHaveLength(RECENT_MAX);
  });

  it("survives broken or blocked storage", () => {
    localStorage.setItem(RECENT_KEY, "not json");
    expect(readRecent()).toEqual([]);
    localStorage.setItem(RECENT_KEY, JSON.stringify([1, "😀", null]));
    expect(readRecent()).toEqual(["😀"]);
  });
});
