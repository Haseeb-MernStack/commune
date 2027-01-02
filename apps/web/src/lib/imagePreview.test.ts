import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_MAX_SIDE, canMakePreview, makePreview } from "./images";

const file = (type = "image/jpeg") => new File(["x"], "photo.jpg", { type });

describe("composer preview", () => {
  const close = vi.fn();
  let drawn: { w: number; h: number } | null;

  beforeEach(() => {
    drawn = null;
    close.mockReset();
    URL.createObjectURL = vi.fn(() => "blob:small");
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 4000, height: 3000, close })),
    );
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag !== "canvas") return document.createElementNS("http://www.w3.org/1999/xhtml", tag);
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: (_s: unknown, _x: number, _y: number, w: number, h: number) => {
            // The first call is the small picture; later calls measure the average colour.
            drawn ??= { w, h };
          },
          getImageData: () => ({ data: [10, 20, 30, 255] }),
        }),
        toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(["s"], { type: "image/webp" })),
      };
      return canvas as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("draws a small picture and keeps the real size of the photo", async () => {
    const result = await makePreview(file());
    expect(result?.url).toBe("blob:small");
    expect(result?.size).toMatchObject({ width: 4000, height: 3000, color: "#0a141e" });
    expect(drawn).toEqual({ w: PREVIEW_MAX_SIDE, h: 480 });
  });

  it("releases the decoded photo", async () => {
    await makePreview(file());
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not enlarge a photo that is already small", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 200, height: 100, close })),
    );
    await makePreview(file());
    expect(drawn).toEqual({ w: 200, h: 100 });
  });

  it("leaves GIFs alone so they keep their animation", async () => {
    expect(canMakePreview(file("image/gif"))).toBe(false);
    expect(await makePreview(file("image/gif"))).toBeNull();
  });

  it("returns null when the browser cannot decode the photo", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("nope");
      }),
    );
    expect(await makePreview(file())).toBeNull();
  });

  it("is not available without createImageBitmap", () => {
    vi.stubGlobal("createImageBitmap", undefined);
    expect(canMakePreview(file())).toBe(false);
  });
});
