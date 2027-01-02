import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { HUES, hueFor, hueIndexFor } from "./hue";

describe("hueFor", () => {
  // Worked out by hand from the hash: h = h * 31 + charCode for each character, then h % 8.
  it.each([
    ["", 0],
    ["a", 1],
    ["b", 2],
    ["c", 3],
    ["ab", 1],
    ["ac", 2],
  ])("maps %j to colour number %i", (name, index) => {
    expect(hueIndexFor(name)).toBe(index);
    expect(hueFor(name)).toBe(HUES[index]);
  });

  it("gives the same colour every time for the same name", () => {
    expect(hueFor("alice")).toBe(hueFor("alice"));
    expect(hueFor("general")).toBe(hueFor("general"));
  });

  it("can give different names different colours", () => {
    expect(hueFor("a")).not.toBe(hueFor("b"));
    const colours = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((n) => hueFor(n)));
    expect(colours.size).toBe(HUES.length);
  });

  it("does not throw on an empty string and returns the first colour", () => {
    expect(() => hueFor("")).not.toThrow();
    expect(hueFor("")).toBe(HUES[0]);
  });

  it.each([
    ["a very long name ".repeat(1000)],
    ["émile"],
    ["日本語のコミュニティ"],
    ["🎉🎉🎉"],
    ["  spaces  "],
    ["\u0000"],
  ])("always returns a colour from the set for %j", (name) => {
    // A long name overflows a plain number, so this checks the index never goes negative.
    expect(HUES).toContain(hueFor(name));
  });

  it("returns a bg and an fg for every colour in the set", () => {
    expect(HUES).toHaveLength(8);
    for (const hue of HUES) {
      expect(hue.bg).toMatch(/^#[0-9A-F]{6}$/i);
      expect(hue.fg).toMatch(/^#([0-9A-F]{3}|[0-9A-F]{6})$/i);
    }
  });

  it("returns an object with bg and fg for any name", () => {
    for (const name of ["", "a", "someone", "x".repeat(500)]) {
      const hue = hueFor(name);
      expect(hue).toHaveProperty("bg");
      expect(hue).toHaveProperty("fg");
    }
  });

  it("defines one avatar-hue class per colour with the same colours", () => {
    const css = readFileSync(resolve(__dirname, "../styles/theme.css"), "utf8");
    for (const [index, hue] of HUES.entries()) {
      const block = css.match(new RegExp(`\\.avatar-hue-${index}\\s*\\{([^}]*)\\}`))?.[1];
      expect(block, `.avatar-hue-${index}`).toBeDefined();
      expect(block?.toLowerCase()).toContain(`--avatar-hue-bg: ${hue.bg.toLowerCase()};`);
      expect(block?.toLowerCase()).toContain(`--avatar-hue-fg: ${hue.fg.toLowerCase()};`);
    }
  });
});
