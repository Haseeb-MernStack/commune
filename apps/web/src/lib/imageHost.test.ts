import { describe, expect, it } from "vitest";
import { imageTransform, storedImageUrl } from "./imageHost";

const FILE = "/uploads/0123456789abcdef0123456789abcdef.jpg";
const HOST = "https://res.cloudinary.com/demo/image/upload";
const ID = "0123456789abcdef0123456789abcdef";

describe("storedImageUrl", () => {
  it("goes straight to the image host when one is set", () => {
    expect(storedImageUrl(FILE, {}, 0, HOST)).toBe(`${HOST}/f_auto,q_auto/commune/${ID}`);
    expect(storedImageUrl(FILE, { width: 800 }, 0, `${HOST}/`)).toBe(
      `${HOST}/c_limit,w_800,f_auto,q_auto/commune/${ID}`,
    );
    expect(storedImageUrl(FILE, { square: 128 }, 0, HOST)).toBe(
      `${HOST}/c_fill,g_face,w_128,h_128,f_auto,q_auto/commune/${ID}`,
    );
  });

  it("asks again after a failed load", () => {
    expect(storedImageUrl(FILE, { width: 480 }, 2, HOST)).toMatch(/\/commune\/[0-9a-f]+\?retry=2$/);
  });

  it("keeps the API address when no image host is set", () => {
    expect(storedImageUrl(FILE, { square: 64 }, 0, "")).toMatch(/\/uploads\/.*\.jpg\?s=64$/);
    expect(storedImageUrl(FILE, { width: 800 }, 1, "")).toMatch(/\?w=800&retry=1$/);
  });

  it("leaves addresses that are not stored uploads alone", () => {
    expect(storedImageUrl("https://example.com/a.jpg", {}, 0, HOST)).toBe(
      "https://example.com/a.jpg",
    );
    expect(storedImageUrl("/uploads/../x.png", {}, 0, HOST)).not.toContain("res.cloudinary.com");
  });

  it("only offers sizes the server delivers", () => {
    expect(imageTransform({ square: 100 })).toBe("f_auto,q_auto");
    expect(imageTransform({ width: 999 })).toBe("f_auto,q_auto");
  });
});
