import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCENT_OPTIONS,
  ACCENT_STORAGE_KEY,
  applyAccentPreference,
  getAccentPreference,
  type AccentId,
} from "./accent";

// vitest runs from apps/web, so these paths are relative to that folder.
const themeCss = readFileSync(resolve(process.cwd(), "src/styles/theme.css"), "utf8");
const indexHtml = readFileSync(resolve(process.cwd(), "index.html"), "utf8");

afterEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.accent;
  vi.restoreAllMocks();
});

describe("accent preference", () => {
  it("defaults when nothing or something unknown is saved", () => {
    expect(getAccentPreference()).toBe("default");
    window.localStorage.setItem(ACCENT_STORAGE_KEY, "hotpink");
    expect(getAccentPreference()).toBe("default");
  });

  it("saves and applies a choice", () => {
    expect(applyAccentPreference("teal")).toBe("teal");
    expect(window.localStorage.getItem(ACCENT_STORAGE_KEY)).toBe("teal");
    expect(document.documentElement.dataset.accent).toBe("teal");
    expect(getAccentPreference()).toBe("teal");
  });

  it("treats an unknown value as the default instead of applying it", () => {
    expect(applyAccentPreference("javascript:alert(1)" as AccentId)).toBe("default");
    expect(document.documentElement.dataset.accent).toBe("default");
  });

  it("still applies for this visit when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(getAccentPreference()).toBe("default");
    expect(applyAccentPreference("rose")).toBe("rose");
    expect(document.documentElement.dataset.accent).toBe("rose");
  });
});

// ---- Readability and consistency of the palette ----

function luminance(hex: string): number {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The `--token: value` pairs of the first rule whose selector is exactly `selector`. */
function tokensOf(selector: string): Record<string, string> {
  const start = themeCss.indexOf(`${selector} {`);
  if (start === -1) return {};
  const body = themeCss.slice(themeCss.indexOf("{", start) + 1, themeCss.indexOf("}", start));
  const tokens: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) tokens[m[1]!] = m[2]!;
  return tokens;
}

const LIGHT_SURFACES = ["#f3f4f9", "#ffffff", "#eceef6"]; // --bg, --surface, --surface-2
const DARK_SURFACES = ["#0b0d13", "#141822", "#1c2130"];
const LIGHT_BUTTON_TEXT = "#ffffff";
const DARK_BUTTON_TEXT = "#0b0d13";

describe("accent palette", () => {
  const lightOf = (id: AccentId) =>
    id === "default" ? tokensOf(":root") : tokensOf(`:root[data-accent="${id}"]`);
  const darkOf = (id: AccentId) =>
    id === "default"
      ? tokensOf(`:root[data-theme="dark"]`)
      : tokensOf(`:root[data-theme="dark"][data-accent="${id}"]`);

  it.each(ACCENT_OPTIONS.map((o) => o.id))("%s: swatches match the stylesheet", (id) => {
    const option = ACCENT_OPTIONS.find((o) => o.id === id)!;
    expect(lightOf(id)["--accent"]).toBe(option.light);
    expect(darkOf(id)["--accent"]).toBe(option.dark);
  });

  it.each(ACCENT_OPTIONS.map((o) => o.id))(
    "%s: text and controls stay readable in both themes",
    (id) => {
      const light = lightOf(id);
      const dark = darkOf(id);
      for (const surface of LIGHT_SURFACES) {
        expect(contrast(light["--accent"]!, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(LIGHT_BUTTON_TEXT, light["--accent"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(LIGHT_BUTTON_TEXT, light["--accent-hover"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light["--accent"]!, light["--accent-soft"]!)).toBeGreaterThanOrEqual(4.5);

      for (const surface of DARK_SURFACES) {
        expect(contrast(dark["--accent"]!, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(DARK_BUTTON_TEXT, dark["--accent"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(DARK_BUTTON_TEXT, dark["--accent-hover"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark["--accent"]!, dark["--accent-soft"]!)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe("first-paint script", () => {
  it("reads the same key and knows every non-default accent", () => {
    expect(indexHtml).toContain(`localStorage.getItem("${ACCENT_STORAGE_KEY}")`);
    for (const option of ACCENT_OPTIONS.filter((o) => o.id !== "default")) {
      expect(indexHtml).toContain(`"${option.id}"`);
    }
  });
});
