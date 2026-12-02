/**
 * Versioned database migration runner.
 *
 *   npm run migrate -w @commune/api            (dry run: lists pending migrations)
 *   npm run migrate -w @commune/api -- --apply (applies pending migrations in order)
 */
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { runMigrations } from "../migrations/runner.js";

async function main() {
  const apply = process.argv.includes("--apply");
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });

  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection is not ready.");
  }

  await runMigrations({ db, apply });
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
