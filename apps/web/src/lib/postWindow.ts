import type { Page, PostDTO } from "@commune/shared";
import { pageParams } from "./pageSize";

/**
 * Long lists keep a window of pages, not every page ever loaded.
 *
 * A feed holds every page for as long as its query lives, so after a long session it holds
 * hundreds of posts and images and a phone slows down. With `maxPages`, loading one more page at
 * the bottom drops the page at the top (and the other way round). 10 pages is about 200 posts,
 * which is far more than fits on any screen, while keeping memory flat however long someone
 * scrolls. The pages that were dropped are loaded again, through the API's `after` cursor, when
 * the reader scrolls back up to them (see PostList).
 */
export const MAX_PAGES = 10;

/** Which page to load: the first (nothing), the next older one (`cursor`) or a newer one (`after`). */
export interface PostPageParam {
  cursor?: string;
  after?: string;
}

export const FIRST_PAGE: PostPageParam = {};

/** The query string values for one page of posts. */
export function postPageQuery(param: PostPageParam): {
  cursor?: string;
  after?: string;
  limit?: string;
} {
  if (param.after) return { after: param.after };
  return pageParams(param.cursor);
}

/** Like postPageQuery, for lists whose first page is the server's normal size. */
export function plainPageQuery(param: PostPageParam): { cursor?: string; after?: string } {
  return param.after ? { after: param.after } : { cursor: param.cursor };
}

/** The options that make an infinite post query keep a window of pages. */
export const postWindow = {
  initialPageParam: FIRST_PAGE,
  getNextPageParam: (last: Page<PostDTO>): PostPageParam | undefined =>
    last.nextCursor ? { cursor: last.nextCursor } : undefined,
  getPreviousPageParam: (first: Page<PostDTO>): PostPageParam | undefined =>
    first.previousCursor ? { after: first.previousCursor } : undefined,
  maxPages: MAX_PAGES,
} as const;
