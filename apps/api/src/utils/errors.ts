import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ApiErrorCode } from "@commune/shared";

/** The code an error gets when nothing more specific is set. */
export function codeForStatus(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return "BAD_REQUEST";
    case 401:
      return "UNAUTHORIZED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 414:
      return "URI_TOO_LONG";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 429:
      return "RATE_LIMITED";
    case 431:
      return "HEADERS_TOO_LARGE";
    case 502:
      return "BAD_GATEWAY";
    case 503:
      return "SERVICE_UNAVAILABLE";
    default:
      return status >= 500 ? "INTERNAL" : "BAD_REQUEST";
  }
}

export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Stable machine-readable code for clients; see API_ERROR_CODES in @commune/shared. */
    public code: ApiErrorCode = codeForStatus(status),
  ) {
    super(message);
  }
}

export const badRequest = (msg = "Bad request", code?: ApiErrorCode) =>
  new AppError(400, msg, code);
export const unauthorized = (msg = "Unauthorized", code?: ApiErrorCode) =>
  new AppError(401, msg, code);
export const forbidden = (msg = "Forbidden", code?: ApiErrorCode) => new AppError(403, msg, code);
export const notFound = (msg = "Not found", code?: ApiErrorCode) => new AppError(404, msg, code);
export const conflict = (msg = "Conflict", code?: ApiErrorCode) => new AppError(409, msg, code);

/** Forwards rejected promises from async handlers to the error middleware. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };
