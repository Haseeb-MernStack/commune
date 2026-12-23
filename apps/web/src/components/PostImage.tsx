import { useState } from "react";
import type { PostDTO } from "@commune/shared";
import { postImageSources, POST_IMAGE_SIZES } from "../lib/postImageSrc";

/**
 * A post's image in a box of the right size before it loads, so the feed does not jump.
 * With a known size the box has the image's own shape; an older post without one gets a 4:3
 * box and the image is cropped to fill it. The picture's own main colour (or a soft grey for an
 * older post) shows until the image fades in. The first picture on a page passes `priority`, so
 * it is fetched at once; every other one waits until it is near the screen.
 */
export default function PostImage({
  post,
  priority = false,
}: {
  post: Pick<
    PostDTO,
    "imageUrl" | "imageWidth" | "imageHeight" | "imageColor" | "imageAlt" | "author"
  >;
  priority?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  if (!post.imageUrl) return null;
  const width = post.imageWidth ?? undefined;
  const height = post.imageHeight ?? undefined;
  const sized = Boolean(width && height);
  const className = ["post-image", sized ? "" : "post-image-unsized", loaded ? "is-loaded" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <img
      className={className}
      {...postImageSources(post.imageUrl)}
      sizes={POST_IMAGE_SIZES}
      alt={post.imageAlt || `Post by @${post.author.username}`}
      width={width}
      height={height}
      style={{
        ...(sized ? { aspectRatio: `${width} / ${height}` } : {}),
        ...(post.imageColor && !loaded ? { backgroundColor: post.imageColor } : {}),
      }}
      loading={priority ? "eager" : "lazy"}
      // React 18 has no fetchPriority prop, so the attribute is set directly.
      ref={(el) => {
        if (el && priority) el.setAttribute("fetchpriority", "high");
      }}
      decoding="async"
      onLoad={() => setLoaded(true)}
    />
  );
}
