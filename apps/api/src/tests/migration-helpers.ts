import { expect } from "vitest";

import {
  runMigrations,
  type Db,
  type Migration,
} from "../migrations/runner.js";

/**
 * Runs a migration twice against the given in-memory `Db` and asserts
 * that the runner applies it on the first run and skips it on the
 * second run, so `up` runs exactly once.
 *
 * Pass the `Db` mock from `migrations.test.ts` (`createMemoryDb()`) as
 * the `db` argument. Use this helper for every new migration, with
 * the migration as the worked example in that file.
 */
export async function assertMigrationIdempotent(
  db: Db,
  migration: Migration,
): Promise<void> {
  const first = await runMigrations({
    db: db,
    apply: true,
    migrations: [migration],
    log: () => {},
  });
  expect(first.applied).toEqual([migration.id]);

  const second = await runMigrations({
    db: db,
    apply: true,
    migrations: [migration],
    log: () => {},
  });
  expect(second.applied).toEqual([]);
  expect(second.skipped).toContain(migration.id);
}
