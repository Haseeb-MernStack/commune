import { useEffect, useRef } from "react";

/**
 * Loads the next page BEFORE the reader reaches the end of the list (800px early), so scrolling
 * feels endless. Put the returned ref on an empty element after the list.
 * `enabled` should be true only when there is a next page and none is loading right now; when it
 * turns true again after a page arrives, the check runs again, so short pages keep filling.
 * `failed` should be true when the last page failed to load: then the element must leave the area
 * and come back before the next load, so a failing server is not asked again and again.
 */
export function useLoadMoreOnVisible(onVisible: () => void, enabled: boolean, failed = false) {
  const ref = useRef<HTMLDivElement | null>(null);
  const callback = useRef(onVisible);
  callback.current = onVisible;

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    let paused = failed;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) paused = false;
        else if (!paused) {
          paused = failed;
          callback.current();
        }
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, failed]);

  return ref;
}
