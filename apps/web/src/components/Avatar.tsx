import { useState } from "react";
import { assetUrl } from "../lib/api";
import { hueFor } from "../lib/hue";
import { storedImageUrl } from "../lib/imageHost";

/** Profile photo, or a colored circle with the user's initial when there is none. */
/** Smallest stored size that is still sharp on a 2x screen (the API offers these four). */
function variant(size: number): number {
  const need = size * 2;
  return [64, 128, 256, 512].find((s) => s >= need) ?? 512;
}

export default function Avatar({
  username,
  url,
  size = 40,
}: {
  username: string;
  url?: string | null;
  size?: number;
}) {
  // The address that failed to load, so a new photo is tried again and a broken one never shows
  // the browser's broken-image icon.
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  // Stored photos are asked for at the size they are shown, so lists and comments stay light.
  const src = url
    ? url.startsWith("/uploads/")
      ? storedImageUrl(url, { square: variant(size) })
      : assetUrl(url)
    : undefined;
  if (src && src !== failed) {
    return (
      <img
        className="avatar"
        src={src}
        alt=""
        width={size}
        height={size}
        style={style}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(src)}
      />
    );
  }
  const hue = hueFor(username);
  // A photo that failed is decorative like the photo itself (alt=""), so it is not announced.
  const label = src
    ? { "aria-hidden": true as const }
    : { role: "img", "aria-label": `${username}, no profile photo` };
  return (
    <span
      className="avatar avatar-fallback"
      style={{
        ...style,
        background: `linear-gradient(145deg, ${hue.bg}, color-mix(in srgb, ${hue.bg} 62%, #14183a))`,
        color: hue.fg,
      }}
      {...label}
    >
      <span className="avatar-initial" aria-hidden="true">
        {username.charAt(0).toUpperCase()}
      </span>
    </span>
  );
}
