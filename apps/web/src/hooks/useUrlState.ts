import { useCallback, useLayoutEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Tabs and filters kept in the query string, so reload, Back and a shared link show the same view.
 *
 * Parameters in use (keep this list current):
 *
 * | Page        | Parameter | Values (first is the default, left out of the URL) |
 * | ----------- | --------- | -------------------------------------------------- |
 * | Explore     | `tab`     | latest, trending                                    |
 * | Communities | `tab`     | all, mine                                           |
 * | Admin       | `view`    | reports, errors                                     |
 * | Admin       | `status`  | open, resolved, dismissed                           |
 * | Search      | `type`    | people, posts (next to the free-text `q`)           |
 * | Search      | `since`   | any, day, week, month, year (posts only)            |
 * | Search      | `media`   | any, image (posts only)                             |
 * | Search      | `from`    | anyone, following (posts only)                      |
 */

/** Marks a navigation that only changes the view in place, so `ScrollRestorer` does not move. */
export const KEEP_SCROLL = { keepScroll: true } as const;

/** A function whose identity never changes but which always runs the latest `fn`. */
export function useStableCallback<A extends unknown[]>(fn: (...args: A) => void) {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}

export interface SetUrlStateOptions {
  /** Overwrite the current history entry instead of adding one, so Back skips this change. */
  replace?: boolean;
}

/**
 * Reads and writes one query parameter, limited to a fixed set of values.
 *
 * A missing or unknown value reads as `fallback`, so text from the URL is never rendered.
 * Other parameters are left alone. The setter keeps the same identity between renders, so it is
 * safe to pass to memoized children.
 */
export function useUrlState<const T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: NoInfer<T>,
) {
  const [params, setParams] = useSearchParams();
  const raw = params.get(key);
  const value: T = allowed.find((option) => option === raw) ?? fallback;

  const setValue = useStableCallback((next: T, { replace = false }: SetUrlStateOptions = {}) => {
    const updated = new URLSearchParams(params);
    if (next === fallback) updated.delete(key);
    else updated.set(key, next);
    if (updated.toString() === params.toString()) return;
    // Same view, different URL (tidying `?tab=nonsense`): not worth a history entry.
    setParams(updated, { replace: replace || next === value, state: KEEP_SCROLL });
  });

  return [value, setValue] as const;
}
