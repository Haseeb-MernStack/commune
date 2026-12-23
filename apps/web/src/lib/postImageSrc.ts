import { assetUrl } from "./api";

/** Widths the server can deliver a post picture at (?w=). Keep in step with POST_WIDTHS in the API. */
export const POST_IMAGE_WIDTHS = [480, 800, 1200];

/** The picture is at most as wide as the feed column (about 620px), or the screen on a phone. */
export const POST_IMAGE_SIZES = "(min-width: 700px) 620px, 100vw";

/**
 * The address of a post picture and its smaller versions, so a phone downloads 480 or 800 pixels
 * instead of the full 1600. Pictures that are not stored uploads have no smaller versions.
 */
export function postImageSources(url: string): { src: string; srcSet?: string } {
  const src = assetUrl(url) ?? url;
  if (!url.startsWith("/uploads/")) return { src };
  return { src, srcSet: POST_IMAGE_WIDTHS.map((w) => `${src}?w=${w} ${w}w`).join(", ") };
}
