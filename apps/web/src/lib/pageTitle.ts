import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { getBaseTitle, setBaseTitle } from "./badge";

/** Longest name shown in the tab before it is cut with an ellipsis. */
export const PAGE_TITLE_MAX = 60;

/** `name · Commune`, on one line and at most PAGE_TITLE_MAX characters for the name. */
export function pageTitle(name: string): string {
  const chars = Array.from(name.replace(/\s+/g, " ").trim());
  const short =
    chars.length > PAGE_TITLE_MAX
      ? `${chars
          .slice(0, PAGE_TITLE_MAX - 1)
          .join("")
          .trimEnd()}…`
      : chars.join("");
  return `${short} · Commune`;
}

/**
 * Gives the tab a more precise title once the page has loaded what it shows ("Post by @sam"),
 * on top of the route title set by RouteMeta. Nothing changes while `name` is empty, and the
 * previous title comes back when the page goes away. The unread count prefix still applies,
 * since the title goes through `setBaseTitle`.
 */
export function usePageTitle(name: string | null | undefined): void {
  // RouteMeta sets the route title again when the path changes, so apply ours after it, even
  // when the name is the same (two posts by the same person).
  const { pathname } = useLocation();
  useEffect(() => {
    if (!name) return;
    const previous = getBaseTitle();
    setBaseTitle(pageTitle(name));
    return () => setBaseTitle(previous);
  }, [name, pathname]);
}
