import { useLayoutEffect } from "react";
import type { RefObject } from "react";

/**
 * Grow a textarea with its text, for browsers without CSS `field-sizing: content`
 * (older Safari). Where the CSS is supported it does the work and this stays out
 * of the way. The CSS `max-height` still caps the box, then it scrolls inside.
 * Pass extra deps when the same text can land in a fresh textarea, such as
 * switching which comment is being edited.
 */
export function useAutosize(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  deps: unknown[] = [],
) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content")) return;
    const resize = () => {
      // Reset first, or the box can grow but never shrink when text is deleted.
      el.style.height = "auto";
      // scrollHeight leaves out the border, so add it back or the last line clips.
      const border = el.offsetHeight - el.clientHeight;
      el.style.height = `${el.scrollHeight + border}px`;
    };
    resize();
    if (typeof ResizeObserver === "undefined") return;
    // Rotating a phone or resizing the window rewraps the text at a new width,
    // so the height has to be measured again. Height-only changes are our own
    // doing, ignoring them stops a resize loop.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps is the caller's extra sizing triggers
  }, [ref, value, ...deps]);
}
