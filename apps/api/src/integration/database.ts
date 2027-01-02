import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { beforeAll } from "vitest";

export const mongoUri = process.env.QUERY_PLAN_MONGODB_URI;

// Register before any seeding hooks. Each suite owns only its randomly named database.
export function useTestDatabase() {
  beforeAll(async () => {
    if (!mongoUri) throw new Error("Set QUERY_PLAN_MONGODB_URI to run integration tests");
    const dbName = `commune_test_${randomUUID()}`;
    await mongoose.connect(mongoUri, { dbName });
    return async () => {
      try {
        if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    };
  }, 60_000);
}
