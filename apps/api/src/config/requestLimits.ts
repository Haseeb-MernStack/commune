import { createServer, type RequestListener, type Server } from "node:http";

/**
 * How large one request may be before it is refused with a 4xx. Real requests stay far below every
 * value, so anything past them is a mistake or an attempt to make the API do needless work.
 * `docs/SECURITY.md` lists the values; change both together.
 */

/** Longest path plus query string. The longest real one, a search with a cursor, is under 1,000. */
export const MAX_URL_LENGTH = 2_000;

/**
 * All request headers together. Leaves room for the cookies of the site's origin and for what
 * proxies add.
 */
export const MAX_HEADER_BYTES = 16 * 1024;

/** `name=value` pairs in a query string, repeated names included. No route reads more than five. */
export const MAX_QUERY_PARAMETERS = 20;

/** Object keys and list items in a JSON body, at every level. The largest real body has under 30. */
export const MAX_BODY_FIELDS = 100;

/** Requests one keep-alive connection may carry before the client has to open a new one. */
export const MAX_REQUESTS_PER_SOCKET = 1_000;

/**
 * The HTTP server of the long-lived process (`server.ts`). Node counts the address and the headers
 * together and answers 431 itself, without a body, when they pass `maxHeaderSize`. It gets room for
 * both limits, so a request within them always reaches the checks in `middleware/requestLimits.ts`.
 * On Vercel the platform owns the server, so there only those checks apply.
 */
export function createLimitedServer(app: RequestListener): Server {
  const server = createServer({ maxHeaderSize: MAX_URL_LENGTH + MAX_HEADER_BYTES }, app);
  server.maxRequestsPerSocket = MAX_REQUESTS_PER_SOCKET;
  return server;
}
