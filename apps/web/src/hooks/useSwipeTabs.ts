import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/** How far the finger must travel sideways, in pixels. */
export const SWIPE_DISTANCE = 64;
/** The swipe must be at least this much more sideways than vertical, so scrolling is left alone. */
export const SWIPE_RATIO = 1.6;
/** A slower drag is not a swipe. */
export const SWIPE_MAX_MS = 800;

export type SwipeDirection = "next" | "prev";

/** Which way a finished touch counts as a swipe, or null when it is a scroll, a tap or too slow. */
export function swipeDirection(dx: number, dy: number, ms: number): SwipeDirection | null {
  if (ms > SWIPE_MAX_MS) return null;
  if (Math.abs(dx) < SWIPE_DISTANCE) return null;
  if (Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return null;
  return dx < 0 ? "next" : "prev";
}

/** Places where a sideways drag already means something else. */
const OWN_GESTURE = "input, textarea, select, [contenteditable], [data-no-swipe]";

/** True when the touch started somewhere that scrolls sideways itself (a code block, a table). */
function scrollsSideways(target: EventTarget | null, boundary: HTMLElement): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== boundary) {
    if (el.matches(OWN_GESTURE)) return true;
    if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 1) {
      const overflowX = getComputedStyle(el).overflowX;
      if (overflowX === "auto" || overflowX === "scroll") return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Lets people swipe sideways inside `ref` to move to the next or previous tab, on touch screens.
 * Nothing is attached for a mouse or a trackpad, a second finger cancels the gesture, and a touch
 * that starts in a form field or in something that scrolls sideways on its own is left alone.
 * Vertical scrolling is never blocked: the listeners are passive.
 */
export function useSwipeTabs(
  ref: RefObject<HTMLElement | null>,
  onSwipe: (direction: SwipeDirection) => void,
  enabled = true,
) {
  const handler = useRef(onSwipe);
  handler.current = onSwipe;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let start: { x: number; y: number; at: number } | null = null;

    const onStart = (e: TouchEvent) => {
      start = null;
      if (e.touches.length !== 1) return;
      if (!window.matchMedia("(pointer: coarse)").matches) return;
      if (scrollsSideways(e.target, el)) return;
      const t = e.touches[0];
      if (t) start = { x: t.clientX, y: t.clientY, at: Date.now() };
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) start = null;
    };
    const onEnd = (e: TouchEvent) => {
      const from = start;
      start = null;
      const t = e.changedTouches[0];
      if (!from || !t) return;
      const direction = swipeDirection(
        t.clientX - from.x,
        t.clientY - from.y,
        Date.now() - from.at,
      );
      if (direction) handler.current(direction);
    };
    const reset = () => {
      start = null;
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", reset, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", reset);
    };
  }, [ref, enabled]);
}
