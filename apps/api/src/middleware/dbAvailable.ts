import mongoose from "mongoose";
import type { NextFunction, Request, Response } from "express";

export const DATABASE_UNAVAILABLE_CODE = "DATABASE_UNAVAILABLE";
export const DATABASE_UNAVAILABLE_RETRY_AFTER = 5;

/**
 * Fail fast when MongoDB is unavailable, instead of waiting for
 * serverSelectionTimeoutMS (8s) on every request. Health and readiness
 * stay reachable so they can report the state themselves.
 */
function isHealthPath(req: Request): boolean {
  const path = req.path;
  return (
    path === "/health" ||
    path.startsWith("/health/") ||
    path === "/api/health" ||
    path.startsWith("/api/health/")
  );
}

export function dbAvailable(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (isHealthPath(req) || mongoose.connection.readyState === 1) {
    next();
    return;
  }

  res
    .status(503)
    .set("Retry-After", String(DATABASE_UNAVAILABLE_RETRY_AFTER))
    .json({
      error: "Database unavailable. Try again in a moment.",
      code: DATABASE_UNAVAILABLE_CODE,
      requestId: req.requestId,
    });
}
