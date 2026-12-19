import { describe, expect, it, vi } from "vitest";
import {
  KEEP_BELOW_BYTES,
  TARGET_BYTES,
  planCrop,
  shouldKeepOriginal,
  shrink,
  type Surface,
} from "./imageCore";

const POST = { maxSide: 1600 };
const AVATAR = { maxSide: 512, square: true };

describe("planCrop", () => {
  it("shrinks the longest side to the maximum and keeps the shape", () => {
    const plan = planCrop(4000, 3000, POST);
    expect(plan).toMatchObject({ outW: 1600, outH: 1200, sw: 4000, sh: 3000, sx: 0, sy: 0 });
    expect(plan.scale).toBe(0.4);
  });

  it("never enlarges a small image", () => {
    expect(planCrop(800, 600, POST)).toMatchObject({ outW: 800, outH: 600, scale: 1 });
  });

  it("crops a centred square for profile photos", () => {
    expect(planCrop(4000, 3000, AVATAR)).toMatchObject({
      sx: 500,
      sy: 0,
      sw: 3000,
      sh: 3000,
      outW: 512,
      outH: 512,
    });
    expect(planCrop(3000, 4000, AVATAR)).toMatchObject({ sx: 0, sy: 500, sw: 3000, sh: 3000 });
  });

  it("never gives a zero size", () => {
    expect(planCrop(1, 1, POST)).toMatchObject({ outW: 1, outH: 1 });
  });
});

describe("shouldKeepOriginal", () => {
  it("keeps a small, already small-enough photo and never keeps a square crop", () => {
    expect(shouldKeepOriginal(planCrop(800, 600, POST), KEEP_BELOW_BYTES, POST)).toBe(true);
    expect(shouldKeepOriginal(planCrop(800, 600, POST), KEEP_BELOW_BYTES + 1, POST)).toBe(false);
    expect(shouldKeepOriginal(planCrop(4000, 3000, POST), 1000, POST)).toBe(false);
    expect(shouldKeepOriginal(planCrop(400, 400, AVATAR), 1000, AVATAR)).toBe(false);
  });
});

/** A fake canvas that records its sizes and returns blobs from a script. */
function surface(encode: (type: string, size: number) => Blob | null) {
  const sizes: [number, number][] = [];
  const ctx = {
    imageSmoothingQuality: "low",
    globalCompositeOperation: "source-over",
    fillStyle: "",
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
  };
  const s: Surface = {
    resize(w, h) {
      sizes.push([w, h]);
      return ctx as unknown as CanvasRenderingContext2D;
    },
    encode: (type) => Promise.resolve(encode(type, sizes.length)),
  };
  return { s, sizes, ctx };
}
const blob = (type: string, size: number) => new Blob([new Uint8Array(size)], { type });

describe("shrink", () => {
  const source = {} as CanvasImageSource;

  it("returns keep for a small photo, without touching the canvas", async () => {
    const { s, sizes } = surface(() => blob("image/webp", 10));
    expect(await shrink(source, 800, 600, 1000, POST, s)).toEqual({ kind: "keep" });
    expect(sizes).toHaveLength(0);
  });

  it("encodes WebP at the planned size", async () => {
    const { s, sizes, ctx } = surface((type) => blob(type, 1000));
    const result = await shrink(source, 4000, 3000, 5_000_000, POST, s);
    expect(result).toMatchObject({ kind: "blob", ext: "webp" });
    expect(sizes).toEqual([[1600, 1200]]);
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 0, 0, 4000, 3000, 0, 0, 1600, 1200);
  });

  it("falls back to JPEG on a white background when WebP cannot be written", async () => {
    const { s, ctx } = surface((type) =>
      type === "image/webp" ? blob("image/png", 10) : blob(type, 10),
    );
    const result = await shrink(source, 4000, 3000, 5_000_000, POST, s);
    expect(result).toMatchObject({ kind: "blob", ext: "jpg" });
    expect(ctx.fillStyle).toBe("#fff");
    expect(ctx.globalCompositeOperation).toBe("destination-over");
  });

  it("makes the image a fifth smaller each time it is still too big, then gives up after four", async () => {
    const big = surface((type) => blob(type, TARGET_BYTES + 1));
    await expect(shrink(source, 4000, 3000, 5_000_000, POST, big.s)).rejects.toThrow(
      "That photo is too large to upload. Try a smaller one.",
    );
    expect(big.sizes).toEqual([
      [1600, 1200],
      [1280, 960],
      [1024, 768],
      [819, 614],
    ]);

    const ok = surface((type, n) => blob(type, n < 3 ? TARGET_BYTES + 1 : 1000));
    const result = await shrink(source, 4000, 3000, 5_000_000, POST, ok.s);
    expect(result.kind).toBe("blob");
    expect(ok.sizes).toHaveLength(3);
  });

  it("reports a browser that cannot make a canvas", async () => {
    const none: Surface = { resize: () => null, encode: () => Promise.resolve(null) };
    await expect(shrink(source, 4000, 3000, 5_000_000, POST, none)).rejects.toThrow(
      "This browser can't prepare images",
    );
  });
});
