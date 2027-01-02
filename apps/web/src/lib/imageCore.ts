/**
 * The shrinking logic behind `prepareImage`, free of anything that only exists on the main thread
 * (no `document`, no `window`), so the same code runs in the page and in the image worker.
 */

export interface PrepareOptions {
  /** Longest side in pixels after shrinking. */
  maxSide: number;
  /** Crop to a centred square (profile photos). */
  square?: boolean;
}

export const KEEP_BELOW_BYTES = 600 * 1024;
export const TARGET_BYTES = 2.5 * 1024 * 1024;
const ATTEMPTS = 4;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A canvas the shrinker can draw on and encode, whether it is a DOM canvas or an OffscreenCanvas. */
export interface Surface {
  /** Sets the canvas size and returns its 2D context, or null when the browser cannot make one. */
  resize(width: number, height: number): Ctx | null;
  encode(type: string, quality: number): Promise<Blob | null>;
}

export type ShrinkResult = { kind: "keep" } | { kind: "blob"; blob: Blob; ext: "webp" | "jpg" };

export interface CropPlan {
  /** Crop region in the source image. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Size of the output before any extra shrinking. */
  outW: number;
  outH: number;
  scale: number;
}

/** Where to crop and how large to draw, for an image of this size. */
export function planCrop(width: number, height: number, options: PrepareOptions): CropPlan {
  const side = options.square ? Math.min(width, height) : Math.max(width, height);
  const scale = Math.min(1, options.maxSide / side);
  const sw = options.square ? Math.min(width, height) : width;
  const sh = options.square ? Math.min(width, height) : height;
  return {
    sx: options.square ? (width - sw) / 2 : 0,
    sy: options.square ? (height - sh) / 2 : 0,
    sw,
    sh,
    outW: Math.max(1, Math.round(sw * scale)),
    outH: Math.max(1, Math.round(sh * scale)),
    scale,
  };
}

/** Already small and the right shape: nothing to gain, so the original bytes are kept. */
export function shouldKeepOriginal(plan: CropPlan, fileSize: number, options: PrepareOptions) {
  return plan.scale === 1 && !options.square && fileSize <= KEEP_BELOW_BYTES;
}

/**
 * Draws `source` into the planned size and encodes it: WebP, or JPEG on a white background where
 * the browser cannot write WebP. If the result is over TARGET_BYTES the size is reduced by a fifth
 * and tried again, up to four times. Drawing and encoding only; the caller decodes and closes.
 */
export async function shrink(
  source: CanvasImageSource,
  width: number,
  height: number,
  fileSize: number,
  options: PrepareOptions,
  surface: Surface,
): Promise<ShrinkResult> {
  const plan = planCrop(width, height, options);
  if (shouldKeepOriginal(plan, fileSize, options)) return { kind: "keep" };

  let { outW, outH } = plan;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const ctx = surface.resize(outW, outH);
    if (!ctx) throw new Error("This browser can't prepare images. Try a smaller photo.");
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(source, plan.sx, plan.sy, plan.sw, plan.sh, 0, 0, outW, outH);

    let blob = await surface.encode("image/webp", 0.82);
    let ext: "webp" | "jpg" = "webp";
    if (!blob || blob.type !== "image/webp") {
      // No WebP encoder (older Safari): use JPEG on a white background.
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, outW, outH);
      blob = await surface.encode("image/jpeg", 0.85);
      ext = "jpg";
    }
    if (blob && blob.size <= TARGET_BYTES) return { kind: "blob", blob, ext };
    outW = Math.round(outW * 0.8);
    outH = Math.round(outH * 0.8);
  }
  throw new Error("That photo is too large to upload. Try a smaller one.");
}
