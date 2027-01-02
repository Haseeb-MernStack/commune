import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type mongoose from "mongoose";

export type Db = mongoose.mongo.Db;

export interface Migration {
  id: string;
  up: (db: Db) => Promise<void>;
}

export interface MigrationRecord {
  id: string;
  appliedAt: Date;
}

export interface RunMigrationsOptions {
  db: Db;
  apply?: boolean;
  migrations?: Migration[];
  migrationsDir?: string;
  lockTtlMs?: number;
  now?: () => Date;
  log?: (message: string) => void;
}

export interface RunMigrationsResult {
  dryRun: boolean;
  applied: string[];
  pending: string[];
  skipped: string[];
}

export class MigrationLockError extends Error {
  constructor(message = "Another migration run is already in progress.") {
    super(message);
    this.name = "MigrationLockError";
  }
}

export class MigrationFailedError extends Error {
  readonly migrationId: string;

  constructor(migrationId: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`Migration "${migrationId}" failed: ${detail}`, { cause });
    this.name = "MigrationFailedError";
    this.migrationId = migrationId;
  }
}

const MIGRATIONS_COLLECTION = "migrations";
const LOCKS_COLLECTION = "migration_locks";
const LOCK_ID = "migration-lock";
const DEFAULT_LOCK_TTL_MS = 10 * 60 * 1000;
const MIGRATION_FILE_RE = /^\d+-.+\.(ts|js|mjs)$/;

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

/**
 * Loads numbered migration files (e.g. `0001-name.ts`) from `dir`, sorted by id ascending.
 */
export async function loadMigrations(dir: string): Promise<Migration[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        MIGRATION_FILE_RE.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !entry.name.includes(".test."),
    )
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const migrations: Migration[] = [];
  for (const file of files) {
    const id = file.replace(/\.(ts|js|mjs)$/, "");
    const mod = (await import(pathToFileURL(path.join(dir, file)).href)) as {
      up?: unknown;
    };
    if (typeof mod.up !== "function") {
      throw new Error(`Migration "${file}" must export an up(db) function.`);
    }
    migrations.push({ id, up: mod.up as Migration["up"] });
  }
  return migrations;
}

async function acquireLock(db: Db, owner: string, now: Date, ttlMs: number): Promise<void> {
  const locks = db.collection<{
    _id: string;
    lockedAt: Date;
    expiresAt: Date;
    owner: string;
  }>(LOCKS_COLLECTION);

  const expiresAt = new Date(now.getTime() + ttlMs);
  try {
    const doc = await locks.findOneAndUpdate(
      { _id: LOCK_ID, expiresAt: { $lte: now } },
      { $set: { lockedAt: now, expiresAt, owner } },
      { upsert: true, returnDocument: "after" },
    );
    if (doc && doc.owner !== owner) {
      throw new MigrationLockError();
    }
  } catch (err) {
    if (err instanceof MigrationLockError) throw err;
    if (isDuplicateKeyError(err)) {
      throw new MigrationLockError();
    }
    throw err;
  }
}

async function releaseLock(db: Db, owner: string): Promise<void> {
  const locks = db.collection<{ _id: string; owner: string }>(LOCKS_COLLECTION);
  await locks.deleteOne({ _id: LOCK_ID, owner });
}

/**
 * Runs pending migrations in order. Defaults to dry run (`apply: false`).
 * Acquires an expiring lock document when applying so concurrent runs are refused.
 */
export async function runMigrations(options: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const {
    db,
    apply = false,
    lockTtlMs = DEFAULT_LOCK_TTL_MS,
    now = () => new Date(),
    log = (msg: string) => process.stdout.write(`${msg}\n`),
  } = options;

  const allMigrations = (
    options.migrations
      ? [...options.migrations]
      : await loadMigrations(options.migrationsDir ?? path.dirname(fileURLToPath(import.meta.url)))
  ).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const migrationsCol = db.collection<MigrationRecord>(MIGRATIONS_COLLECTION);

  const getPartition = async () => {
    const appliedDocs = await migrationsCol.find({}).toArray();
    const appliedSet = new Set(appliedDocs.map((d) => d.id));
    const skipped = allMigrations.filter((m) => appliedSet.has(m.id)).map((m) => m.id);
    const pending = allMigrations.filter((m) => !appliedSet.has(m.id));
    return { skipped, pending };
  };

  if (!apply) {
    const { skipped, pending } = await getPartition();
    if (pending.length === 0) {
      log("No pending migrations.");
    } else {
      log(`Pending migrations (${pending.length}):`);
      for (const m of pending) log(`  - ${m.id}`);
      log("\nDry run: nothing was changed. Run again with -- --apply to apply.");
    }
    return {
      dryRun: true,
      applied: [],
      pending: pending.map((m) => m.id),
      skipped,
    };
  }

  const owner = `${os.hostname()}-${process.pid}-${crypto.randomUUID()}`;
  await acquireLock(db, owner, now(), lockTtlMs);

  const applied: string[] = [];
  try {
    const { skipped, pending } = await getPartition();
    if (pending.length === 0) {
      log("No pending migrations.");
      return { dryRun: false, applied: [], pending: [], skipped };
    }

    for (const migration of pending) {
      log(`Applying ${migration.id}...`);
      try {
        await migration.up(db);
        await migrationsCol.insertOne({ id: migration.id, appliedAt: now() });
      } catch (err) {
        throw new MigrationFailedError(migration.id, err);
      }
      applied.push(migration.id);
      log(`Applied ${migration.id}.`);
    }

    return {
      dryRun: false,
      applied,
      pending: [],
      skipped,
    };
  } finally {
    await releaseLock(db, owner);
  }
}
