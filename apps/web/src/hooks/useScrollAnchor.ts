import { useLayoutEffect, useRef } from "react";

/**
 * Keeps what the reader is looking at in the same place on screen when posts are added or removed
 * above it. That happens when a page is loaded at the top of a list, or when the oldest page is
 * dropped from memory (see lib/postWindow.ts). Without it the content jumps, because the browsers
 * differ: some adjust the scroll position by themselves (scroll anchoring) and Safari does not.
 *
 * The first post that is on screen is remembered while scrolling (its id and distance from the
 * top of the window). When `topKey` (the id of the first post in the list) changes because a page
 * was loaded or dropped (`shifting` is true while that page is being fetched), the page is
 * scrolled by however far that post moved. If the browser already compensated, the difference
 * is zero and nothing happens. A change of `topKey` that is not a page shift, such as a newly
 * created post appearing at the top after a refresh, is left alone.
 */
export function useScrollAnchor(topKey: string | undefined, shifting: boolean) {
  const anchor = useRef<{ id: string; top: number } | null>(null);

  useLayoutEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const cards = document.querySelectorAll<HTMLElement>("[data-post-id]");
      for (const el of cards) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > 0) {
          anchor.current = { id: el.dataset.postId ?? "", top: rect.top };
          return;
        }
      }
      anchor.current = null;
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, []);

  const shiftPending = useRef(false);
  if (shifting) shiftPending.current = true;

  const previousKey = useRef(topKey);
  useLayoutEffect(() => {
    if (previousKey.current === topKey) return;
    previousKey.current = topKey;
    const saved = anchor.current;
    if (!saved || !shiftPending.current) return;
    const el = Array.from(document.querySelectorAll<HTMLElement>("[data-post-id]")).find(
      (card) => card.dataset.postId === saved.id,
    );
    if (!el) return;
    const moved = el.getBoundingClientRect().top - saved.top;
    if (Math.abs(moved) >= 1) window.scrollBy(0, moved);
    // Remember where it is now, for the next change.
    anchor.current = { id: saved.id, top: el.getBoundingClientRect().top };
  }, [topKey]);

  // Runs after the effect above, so a finished page fetch is only "pending" for its own change.
  useLayoutEffect(() => {
    if (!shifting) shiftPending.current = false;
  });
}
