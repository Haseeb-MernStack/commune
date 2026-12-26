import type { RequestHandler } from "express";
import {
  MAX_BODY_FIELDS,
  MAX_HEADER_BYTES,
  MAX_QUERY_PARAMETERS,
  MAX_URL_LENGTH,
} from "../config/requestLimits.js";
import { AppError, badRequest } from "../utils/errors.js";

/** Size of the headers as they were sent: `name: value` and a line break for each. */
function headerBytes(rawHeaders: readonly string[]): number {
  // Two entries (name and value) for each header, and four more characters (": " and CRLF).
  return rawHeaders.reduce((total, part) => total + part.length + 2, 0);
}

function overLimit(url: string, rawHeaders: readonly string[], names: string[]): AppError | null {
  if (url.length > MAX_URL_LENGTH) return new AppError(414, "The address is too long");
  if (headerBytes(rawHeaders) > MAX_HEADER_BYTES) {
    return new AppError(431, "The request headers are too large");
  }
  const queryStart = url.indexOf("?");
  const query = queryStart === -1 ? "" : url.slice(queryStart + 1);
  if (query.split("&").filter(Boolean).length > MAX_QUERY_PARAMETERS) {
    return badRequest("Too many query parameters");
  }
  // Queries are flat: `a[b]=1` is refused instead of being read as a nested object or a list.
  if (names.some((name) => name.includes("["))) {
    return badRequest("Nested query parameters are not supported");
  }
  return null;
}

/** Refuses a request whose address, headers or query string is past the limits. */
export const requestLimits: RequestHandler = (req, res, next) => {
  const refused = overLimit(req.originalUrl, req.rawHeaders, Object.keys(req.query));
  // A 414 may be stored by caches unless the answer says otherwise.
  if (refused) res.set("Cache-Control", "no-store");
  next(refused ?? undefined);
};

/** Counts keys and list items at every level, and stops as soon as there are more than `max`. */
function hasMoreFieldsThan(max: number, body: unknown): boolean {
  let fields = 0;
  const pending: unknown[] = [body];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null) continue;
    const children: unknown[] = Object.values(value);
    fields += children.length;
    if (fields > max) return true;
    for (const child of children) pending.push(child);
  }
  return false;
}

/** Refuses a parsed JSON body with too many fields, before any schema looks at it. */
export const bodyFieldLimit: RequestHandler = (req, _res, next) => {
  next(hasMoreFieldsThan(MAX_BODY_FIELDS, req.body) ? badRequest("Too many fields") : undefined);
};
