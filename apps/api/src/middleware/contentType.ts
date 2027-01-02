import type { Request, RequestHandler } from "express";
import { AppError } from "../utils/errors.js";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Write routes that read something else than `application/json`, with the types they take.
 *  - `/api/uploads`: a multipart form with one image.
 *  - `/api/csp-report`: browsers send reports as `application/csp-report` or
 *    `application/reports+json`, and the route has a parser of its own.
 * The payment webhook is not listed because it is registered before this check.
 */
const OTHER_TYPES: Readonly<Record<string, readonly string[]>> = {
  "/api/uploads": ["multipart/form-data"],
  "/api/csp-report": ["application/csp-report", "application/reports+json"],
};

/**
 * Whether the request carries a body. A proxy may forward an empty body in chunks of unknown
 * length, so a chunked body counts only when the client also says what it is.
 */
function hasBody(req: Request): boolean {
  if (req.get("transfer-encoding") !== undefined) return req.get("content-type") !== undefined;
  return Number(req.get("content-length") ?? 0) > 0;
}

/**
 * Refuses a write whose body is not JSON with 415. Without this the JSON parser skips such a body
 * and the route answers as if its fields were missing.
 */
export const requireJsonBody: RequestHandler = (req, _res, next) => {
  if (READ_METHODS.has(req.method) || !hasBody(req)) return next();
  const path = req.path.replace(/\/+$/, "").toLowerCase();
  if (req.is(["application/json", ...(OTHER_TYPES[path] ?? [])])) return next();
  next(new AppError(415, "The request body must be sent as application/json"));
};
