import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "../config/logger.js";
import { recordError } from "../services/errorTracker.js";
import { AppError } from "../utils/errors.js";
import { validRequestId } from "../utils/requestId.js";
import {
    DATABASE_UNAVAILABLE_CODE,
    DATABASE_UNAVAILABLE_RETRY_AFTER,
} from "./dbAvailable.js";

export const notFoundHandler: RequestHandler = (req, res) => {
  // The method and path are echoed (query string removed) so a bad proxy or rewrite setup can
  // be diagnosed from the error shown in the browser.
  const path = req.originalUrl.split("?")[0];
  (req.log ?? logger).warn({ method: req.method, path }, "Route not found");
  res.status(404).json({ error: `Route not found: ${req.method} ${path}` });
};


// Server-selection and network errors from the MongoDB driver mean the
// database is unreachable: answer like the dbAvailable middleware.
function isDatabaseUnavailableError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const name = (err as { name?: unknown }).name;
  const message = (err as { message?: unknown }).message;
  return (
    name === "MongooseServerSelectionError" ||
    name === "MongoServerSelectionError" ||
    name === "MongoNetworkError" ||
    name === "MongoNetworkTimeoutError" ||
    (typeof message === "string" && /server selection/i.test(message))
    );
}


  export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = validRequestId(req.id);
  if (err instanceof AppError) {
    if (err.status >= 500) {
      (req.log ?? logger).error({ err, ...(requestId ? { requestId } : {}) }, "Server error");
      return res
        .status(err.status)
        .json({ error: err.message, ...(requestId ? { requestId } : {}) });
    }
    return res.status(err.status).json({ error: err.message });
  }
  // Malformed JSON body
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON" });
  }
  // Body too large or other client errors raised by the body parser
  const status = (err as { status?: number; statusCode?: number }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    return res
      .status(status)
      .json({ error: status === 413 ? "Request is too large" : "Invalid request" });
  }
  // A malformed id in a URL (not a valid ObjectId)
  if ((err as { name?: string }).name === "CastError") {
    return res.status(404).json({ error: "Not found" });
  }
  // Mongo duplicate key
  if (typeof err === "object" && err !== null && (err as { code?: number }).code === 11000) {
    return res.status(409).json({ error: "Already exists" });
  }
  
    // The database went away mid-request (for example a server-selection
  // timeout): fail fast with the same 503 as the dbAvailable middleware.
    if (isDatabaseUnavailableError(err)) {
      (req.log ?? logger).error(
        { err, ...(requestId ? { requestId } : {} ) },
        "Database unavailable",
        );
      return res
        .status(503)
        .set("Retry-After", String(DATABASE_UNAVAILABLE_RETRY_AFTER))
        .json({
          error: "Database unavailable. Try again in a moment.",
          code: DATABASE_UNAVAILABLE_CODE,
          ...(requestId ? { requestId } : {} ),
        });
    }
    (req.log ?? logger).error({ err, ...(requestId ? { requestId } : {}) }, "Unhandled error");
  const e = err instanceof Error ? err : new Error(String(err));
  void recordError({
    source: "api",
    message: e.message || e.name,
    stack: e.stack,
    route: `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`,
    status: 500,
    requestId,
  });
  // The request id is also in the server log, so a user's report can be matched to it.
  res.status(500).json({ error: "Internal server error", requestId: requestId ?? "" });
};
