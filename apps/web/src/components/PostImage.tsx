import { useState, type MouseEvent } from "react";
import type { PostDTO } from "@commune/shared";
import { postImageSources, POST_IMAGE_SIZES } from "../lib/postImageSrc";
import Icon from "./Icon";

/**
 * A post's image in a box of the right size before it loads, so the feed does not jump.
 * With a known size the box has the image's own shape; an older post without one gets a 4:3
 * box and the image is cropped to fill it. The picture's own main colour (or a soft grey for an
 * older post) shows until the image fades in. The first picture on a page passes `priority`, so
 * it is fetched at once; every other one waits until it is near the screen.
 *
 * A picture that cannot be loaded keeps its box and says so, with a button to try again. With
 * `onOpen` the picture is a button that opens it full screen (`openLabel` names it). The box of a
 * picture that failed is not one, so its "Try again" button is never inside another button.
 */
export default function PostImage({
  post,
  priority = false,
  onOpen,
  openLabel,
}: {
  post: Pick<
    PostDTO,
    "imageUrl" | "imageWidth" | "imageHeight" | "imageColor" | "imageAlt" | "author"
  >;
  priority?: boolean;
  onOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
  openLabel?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  if (!post.imageUrl) return null;
  const width = post.imageWidth ?? undefined;
  const height = post.imageHeight ?? undefined;
  const sized = Boolean(width && height);
  const alt = post.imageAlt || `Post by @${post.author.username}`;
  const box = sized ? { aspectRatio: `${width} / ${height}` } : {};

  if (failed) {
    return (
      <div
        className={["post-image", "post-image-failed", sized ? "" : "post-image-unsized"]
          .filter(Boolean)
          .join(" ")}
        style={box}
      >
        <Icon name="image" size={28} />
        <p className="post-image-failed-text" role="status">
          Picture could not be loaded
          <span className="sr-only">: {alt}</span>
        </p>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            // One new request for each press, never a loop: a picture that fails again comes back here.
            setFailed(false);
            setLoaded(false);
            setRetry((n) => n + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const className = ["post-image", sized ? "" : "post-image-unsized", loaded ? "is-loaded" : ""]
    .filter(Boolean)
    .join(" ");

  const image = (
    <img
      // A new element for each try, so the browser requests an address that is not a stored upload again too.
      key={retry}
      className={className}
      {...postImageSources(post.imageUrl, retry)}
      sizes={POST_IMAGE_SIZES}
      alt={alt}
      width={width}
      height={height}
      style={{
        ...box,
        ...(post.imageColor && !loaded ? { backgroundColor: post.imageColor } : {}),
      }}
      loading={priority ? "eager" : "lazy"}
      // React 18 has no fetchPriority prop, so the attribute is set directly.
      ref={(el) => {
        if (el && priority) el.setAttribute("fetchpriority", "high");
      }}
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
    />
  );

  if (!onOpen) return image;
  return (
    <button type="button" className="image-open" aria-label={openLabel} onClick={onOpen}>
      {image}
    </button>
  );
}
