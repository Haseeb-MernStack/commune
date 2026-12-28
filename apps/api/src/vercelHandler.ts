import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./app.js";
import { connectDb } from "./config/db.js";
import { logger } from "./config/logger.js";
import { runInBackground } from "./utils/background.js";

/**
 * Paths that are answered without waiting for the database.
 *
 * The rule: a path belongs here only if its answer never depends on the database, so it is the
 * same when the database is down. Matching is exact, so `/api/health/ready` still waits.
 *  - `/api/health`: only says that the process is up.
 *  - `/api/csp-report`: always answers 204; the report itself is stored in the background.
 */
const NO_DATABASE_PATHS: ReadonlySet<string> = new Set(["/api/health", "/api/csp-report"]);

// Serverless entry point (Vercel). The Express app is created once per warm instance and the
// MongoDB connection is reused between requests instead of being opened for every one.
const app = createApp();
let ready: Promise<void> | null = null;

function ensureDb(): Promise<void> {
  ready ??= connectDb().catch((err: unknown) => {
    ready = null; // try again on the next request
    throw err;
  });
  return ready;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? "").split("?")[0] ?? "";
  if (NO_DATABASE_PATHS.has(path)) {
    // Still start the connection, so the next request finds it ready.
    runInBackground(ensureDb, "database connection");
    app(req, res);
    return;
  }

  try {
    await ensureDb();
  } catch (err) {
    logger.error({ err }, "Database connection failed");
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Service temporarily unavailable" }));
    return;
  }
  app(req, res);
}
