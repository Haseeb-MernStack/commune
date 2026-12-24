import { useLayoutEffect } from "react";
import type { RefObject } from "react";

/**
 * Grow a textarea with its text, for browsers without CSS `field-sizing: content`
 * (older Safari). Where the CSS is supported it does the work and this stays out
 * of the way. The CSS `max-height` still caps the box, then it scrolls inside.
 */
export function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content")) return;
    // Reset first, or the box can grow but never shrink when text is deleted.
    el.style.height = "auto";
    // scrollHeight leaves out the border, so add it back or the last line clips.
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${el.scrollHeight + border}px`;
  }, [ref, value]);
}
