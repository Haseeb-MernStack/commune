import { describe, expect, it } from "vitest";
import { POST_IMAGE_WIDTHS, postImageSources } from "./postImageSrc";

describe("postImageSources", () => {
  it("lists every width the server delivers", () => {
    const { src, srcSet } = postImageSources("/uploads/0123456789abcdef0123456789abcdef.jpg");
    expect(src).toContain("/uploads/0123456789abcdef0123456789abcdef.jpg");
    for (const w of POST_IMAGE_WIDTHS) expect(srcSet).toContain(`?w=${w} ${w}w`);
  });

  it("gives no smaller versions for an address that is not a stored upload", () => {
    expect(postImageSources("https://example.com/a.jpg").srcSet).toBeUndefined();
  });
});
