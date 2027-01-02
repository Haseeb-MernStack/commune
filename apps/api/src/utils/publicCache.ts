import type { Response } from "express";

/**
 * Marks a response as public and the same for every viewer, so browsers and the CDN may keep
 * it for `cacheControl`. Express adds a weak ETag to the body (see `app.set("etag")`), so a
 * client that sends it back in `If-None-Match` gets a 304 with no body while nothing changed.
 *
 * Only for routes that never read who is asking. `Vary: Authorization` keeps a shared cache
 * from ever answering a signed-in request with a copy made for someone else, should one of
 * these routes start to depend on the viewer later.
 */
export function setPublicCache(res: Response, cacheControl: string): void {
  res.set("Cache-Control", cacheControl);
  res.vary("Authorization");
}
