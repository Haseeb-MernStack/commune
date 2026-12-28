/**
 * Finds posts whose like or comment count does not match the likes and comments that exist.
 *
 *   npm run counts:check -w @commune/api          (only reports the number of differences)
 *   npm run counts:check -w @commune/api -- --fix (also writes the right numbers)
 */
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { checkPostCounts, describePostCounts } from "../services/postCounts.js";

async function main() {
  const fix = process.argv.includes("--fix");
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });

  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection is not ready.");
  }

  const result = await checkPostCounts({ db, fix });
  for (const line of describePostCounts(result, fix)) console.log(line);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
