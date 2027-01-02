import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_SOURCE_IMAGE_BYTES } from "@commune/shared";
import { shrink, type PrepareOptions, type ShrinkResult, type Surface } from "./imageCore";
import { canUseImageWorker, shrinkInWorker } from "./imageWorkerClient";

const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** Some Android browsers leave File.type empty, so fall back to the file extension. */
function typeOf(file: File): string {
  if (file.type) return file.type;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext ? `image/${ext}` : "";
}

/** Quick check so people get instant feedback. The server validates again. */
export function validateImage(file: File): string | null {
  const type = typeOf(file);
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(type)) {
    return "Choose a PNG, JPEG, GIF or WebP image.";
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    return `Photo must be ${mb(MAX_SOURCE_IMAGE_BYTES)} MB or smaller.`;
  }
  if (type === "image/gif" && file.size > MAX_IMAGE_BYTES) {
    return `GIFs must be ${mb(MAX_IMAGE_BYTES)} MB or smaller. Try a shorter one.`;
  }
  return null;
}

export type { PrepareOptions };

export const POST_PHOTO: PrepareOptions = { maxSide: 1600 };
export const AVATAR_PHOTO: PrepareOptions = { maxSide: 512, square: true };

async function decode(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall back to an <img> element below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("We couldn't read that image. Try another photo.");
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** The same shrinking, done on the page. Used where there is no worker, and when the worker cannot decode a file. */
async function shrinkOnMainThread(file: File, options: PrepareOptions): Promise<ShrinkResult> {
  const decoded = await decode(file);
  try {
    const canvas = document.createElement("canvas");
    const surface: Surface = {
      resize(width, height) {
        canvas.width = width;
        canvas.height = height;
        return canvas.getContext("2d");
      },
      encode: (type, quality) => toBlob(canvas, type, quality),
    };
    return await shrink(decoded.source, decoded.width, decoded.height, file.size, options, surface);
  } finally {
    decoded.close();
  }
}

/**
 * Shrinks a photo before upload: phone photos are often 5 to 12 MB, which is slow on mobile data
 * and larger than the server accepts. Output is WebP (JPEG where the browser cannot write WebP),
 * at most `maxSide` pixels, and normally a few hundred KB. GIFs are sent as they are, so they
 * keep their animation. The work runs in a Web Worker where the browser supports it, so typing and
 * scrolling stay smooth while a large photo is processed; otherwise it runs on the page as before.
 * Re-encoding the pixels also drops the photo's metadata (EXIF, including location).
 */
export async function prepareImage(
  file: File,
  options: PrepareOptions,
  signal?: AbortSignal,
): Promise<File> {
  const problem = validateImage(file);
  if (problem) throw new Error(problem);
  if (typeOf(file) === "image/gif") return file;

  let result: ShrinkResult | "fallback" = "fallback";
  if (canUseImageWorker()) result = await shrinkInWorker(file, options, signal);
  if (result === "fallback") result = await shrinkOnMainThread(file, options);

  if (result.kind === "keep") return file;
  return new File([result.blob], `photo.${result.ext}`, { type: result.blob.type });
}

export interface ImageSize {
  width: number;
  height: number;
  /** The image's main colour as "#rrggbb", when the browser could work it out. */
  color?: string;
}

/** The average colour of a loaded image, from a 1x1 canvas. Null where canvas is unavailable. */
export function averageColor(img: CanvasImageSource): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a === undefined || a < 16) return null; // Transparent: a colour would be misleading.
    return `#${[r, g, b].map((n) => (n ?? 0).toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return null;
  }
}

/** The longest side, in pixels, of the small picture shown in the composer. */
export const PREVIEW_MAX_SIDE = 640;

export interface PhotoPreview {
  /** An object URL of the small picture. The caller revokes it when done. */
  url: string;
  /** The size and main colour of the original photo, as `measureImage` reports them. */
  size: ImageSize;
}

/**
 * Whether `makePreview` can run here. GIFs are excluded so they keep their animation in the
 * composer; the caller then shows the original file as before.
 */
export function canMakePreview(file: File): boolean {
  return (
    typeof createImageBitmap === "function" &&
    typeof document !== "undefined" &&
    typeOf(file) !== "image/gif"
  );
}

/**
 * A small picture of a photo for the composer, plus the photo's real size and colour.
 *
 * Showing the chosen file directly makes the browser keep the whole decoded camera picture in
 * memory for as long as it is on screen (a 12 megapixel photo is about 48 MB), and reading its
 * size decodes it a second time. Here the photo is decoded once, drawn into a small canvas and
 * released at once, so only the small picture stays in memory. Returns null when the browser
 * cannot do this; the caller then falls back to the original file.
 */
export async function makePreview(file: File): Promise<PhotoPreview | null> {
  if (!canMakePreview(file)) return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = bitmap;
    if (width <= 0 || height <= 0) return null;
    const scale = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const color = averageColor(canvas);
    // WebP keeps transparency; a browser that cannot write it returns PNG, which is also fine.
    const blob = await toBlob(canvas, "image/webp", 0.8);
    if (!blob) return null;
    return {
      url: URL.createObjectURL(blob),
      size: { width, height, ...(color ? { color } : {}) },
    };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/**
 * The pixel size of an image the browser can open, or null when it cannot be read. Posts store
 * it so feeds can reserve the image's space before it loads; the upload keeps the same shape.
 */
export function measureImage(src: string): Promise<ImageSize | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return resolve(null);
      const color = averageColor(img);
      resolve({
        width: img.naturalWidth,
        height: img.naturalHeight,
        ...(color ? { color } : {}),
      });
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
