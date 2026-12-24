import { assetUrl } from "./api";

/**
 * Where stored pictures are delivered from. When the site is built with VITE_IMAGE_HOST (the
 * image host's delivery address up to and including the folder, for example
 * "https://res.cloudinary.com/<cloud>/image/upload"), the browser loads pictures from there
 * directly. Without it, pictures go through the API's /uploads/ address, which redirects to the
 * image host (or serves the file when it is stored on the server's disk).
 */
const HOST = (import.meta.env.VITE_IMAGE_HOST ?? "").trim().replace(/\/+$/, "");

/** The folder the API uploads into. Keep in step with FOLDER in uploadService. */
const FOLDER = "commune";

/** Sizes the image host is asked for. Keep in step with AVATAR_SIZES and POST_WIDTHS in the API. */
export const AVATAR_SIZES = [64, 128, 256, 512];
export const POST_WIDTHS = [480, 800, 1200];

export type ImageSize = { square?: number; width?: number };

/** Mirrors imageTransform in the API: automatic format and quality, a face-centred square for a
 * profile photo, or a width limit for a post picture. */
export function imageTransform({ square, width }: ImageSize = {}): string {
  if (square && AVATAR_SIZES.includes(square)) {
    return `c_fill,g_face,w_${square},h_${square},f_auto,q_auto`;
  }
  if (width && POST_WIDTHS.includes(width)) return `c_limit,w_${width},f_auto,q_auto`;
  return "f_auto,q_auto";
}

const STORED = /^\/uploads\/([A-Za-z0-9_-]+)\.[a-z]+$/;

/**
 * The address to load a stored upload from, at the requested size. `retry` counts the times the
 * person asked to load a picture that failed, so the browser asks again instead of reusing the
 * failure. Anything that is not a stored upload is returned as it is.
 */
export function storedImageUrl(
  path: string,
  size: ImageSize = {},
  retry = 0,
  host: string = HOST,
): string {
  const match = STORED.exec(path);
  const again = retry > 0 ? `retry=${retry}` : "";
  if (host && match) {
    const direct = `${host.replace(/\/+$/, "")}/${imageTransform(size)}/${FOLDER}/${match[1]}`;
    return again ? `${direct}?${again}` : direct;
  }
  if (!path.startsWith("/")) return path;
  const query = [
    size.square ? `s=${size.square}` : "",
    size.width ? `w=${size.width}` : "",
    again,
  ].filter(Boolean);
  const base = assetUrl(path) ?? path;
  return query.length ? `${base}?${query.join("&")}` : base;
}
