import { describe, expect, it } from "vitest";
import { escapeRegex } from "../utils/regex.js";

describe("escapeRegex", () => {
  it("puts a backslash in front of every regex special character", () => {
    const specials = [".", "*", "+", "?", "^", "$", "{", "}", "(", ")", "|", "[", "]", "\\"];
    for (const ch of specials) {
      expect(escapeRegex(ch), ch).toBe(`\\${ch}`);
    }
  });

  it("escapes all of them together", () => {
    expect(escapeRegex(".*+?^${}()|[]\\")).toBe("\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\");
  });

  it("escapes every occurrence, not just the first", () => {
    expect(escapeRegex("a.b.c")).toBe("a\\.b\\.c");
    expect(escapeRegex("1+1=2+2")).toBe("1\\+1=2\\+2");
  });

  it("leaves plain text alone", () => {
    for (const text of ["", "hello", "Hello World", "user_name-42", "a b c", "é ü 日本 😀"]) {
      expect(escapeRegex(text)).toBe(text);
    }
  });

  it("does not escape characters that are safe in a pattern", () => {
    expect(escapeRegex("-_/@#%&=:;,!~'\"<>`")).toBe("-_/@#%&=:;,!~'\"<>`");
  });

  it("makes a RegExp match the text literally", () => {
    for (const text of ["a.b", "(x)+", "[abc]", "1*2", "^start$", "a|b", "back\\slash", "{2}"]) {
      expect(new RegExp(`^${escapeRegex(text)}$`).test(text), text).toBe(true);
    }
  });

  it("stops special characters from acting as a pattern", () => {
    expect(new RegExp(`^${escapeRegex("a.c")}$`).test("abc")).toBe(false);
    expect(new RegExp(escapeRegex("a*")).test("aaa")).toBe(false);
    expect(new RegExp(`^${escapeRegex("a|b")}$`).test("a")).toBe(false);
    expect(new RegExp(`^${escapeRegex("[ab]")}$`).test("a")).toBe(false);
    expect(new RegExp(`^${escapeRegex(".*")}$`, "i").test("anything")).toBe(false);
  });

  it("is safe to build a pattern from a user search with a stray bracket or paren", () => {
    expect(() => new RegExp(escapeRegex("(unclosed"))).not.toThrow();
    expect(() => new RegExp(escapeRegex("[unclosed"))).not.toThrow();
    expect(() => new RegExp(escapeRegex("\\"))).not.toThrow();
  });
});
