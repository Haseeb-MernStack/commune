/**
 * Size of the first page of a feed. Only about three posts fit on a phone screen, so the first
 * response stays small and the next page (requested early by useLoadMoreOnVisible) is full size.
 * index.html asks for the same size in its early request, so both share one response.
 */
export const FIRST_PAGE_SIZE = 8;

/** Query params for one page: a smaller limit for the first page, the server default after it. */
export function pageParams(cursor: string | undefined): { cursor?: string; limit?: string } {
  return cursor ? { cursor } : { limit: String(FIRST_PAGE_SIZE) };
}
