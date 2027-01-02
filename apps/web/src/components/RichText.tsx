import { memo, useMemo } from "react";
import { splitLinks, type TextPart } from "@commune/shared";
import { highlightText } from "../lib/highlight";

const MAX_LINK_CACHE_ENTRIES = 200;
const MAX_CACHED_TEXT_LENGTH = 4096;
const parsedLinksCache = new Map<string, readonly TextPart[]>();

function parseLinksCached(text: string): readonly TextPart[] {
  if (text.length > MAX_CACHED_TEXT_LENGTH) return splitLinks(text);
  const cached = parsedLinksCache.get(text);
  if (cached !== undefined) {
    // Refresh insertion order so frequently viewed posts stay hot.
    parsedLinksCache.delete(text);
    parsedLinksCache.set(text, cached);
    return cached;
  }
  const parts = splitLinks(text);
  if (parsedLinksCache.size >= MAX_LINK_CACHE_ENTRIES) {
    const oldestKey = parsedLinksCache.keys().next().value;
    if (oldestKey !== undefined) parsedLinksCache.delete(oldestKey);
  }
  parsedLinksCache.set(text, parts);
  return parts;
}

/**
 * Plain user text with web links turned into real links. Everything else stays text, so nothing a
 * person types can become markup. Links open in a new tab (or the in-app browser sheet when Commune
 * is installed on a phone) and never pass our address on to the other site.
 */
function RichText({ text, highlight }: { text: string; highlight?: string }) {
  const parts = useMemo(() => parseLinksCached(text), [text]);
  const query = highlight ?? "";

  return (
    <>
      {parts.map((part, i) =>
        part.type === "text" ? (
          highlightText(part.value, query)
        ) : (
          <a
            key={i}
            className="rich-link"
            href={part.href}
            data-external-link={new URL(part.href).origin !== window.location.origin || undefined}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            title={part.href}
            // The post card and comments sit inside clickable areas; a link click is only a link click.
            onClick={(e) => e.stopPropagation()}
          >
            {highlightText(part.label, query)}
          </a>
        ),
      )}
    </>
  );
}

export default memo(RichText);
