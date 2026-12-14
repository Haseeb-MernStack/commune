import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { up as lowercaseUsernamesUp } from "../migrations/0001-lowercase-usernames.js";
import { up as removeOrphanPostViewsUp } from "../migrations/0002-remove-orphan-post-views.js";
import {
  type Db,
  type Migration,
  MigrationLockError,
  loadMigrations,
  runMigrations,
} from "../migrations/runner.js";
import { assertMigrationIdempotent } from "./migration-helpers.js";

type Doc = Record<string, unknown>;

function matches(doc: Doc, filter: Doc): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    const val = doc[key];
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
      const ops = cond as Record<string, unknown>;
      if ("$in" in ops) {
        if (!(ops.$in as unknown[]).some((v) => String(v) === String(val))) return false;
      }
      if ("$lte" in ops) {
        if (!(val instanceof Date) || !(ops.$lte instanceof Date) || val > ops.$lte) {
          return false;
        }
      }
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

/**
 * Minimal in-memory stand-in for MongoDB collections used by the migration runner.
 * Enforces unique `_id` on upsert so active locks trigger code 11000 just like MongoDB.
 */
function createMemoryDb() {
  const store = new Map<string, Doc[]>();

  const getRows = (name: string) => {
    let rows = store.get(name);
    if (!rows) {
      rows = [];
      store.set(name, rows);
    }
    return rows;
  };

  const db = {
    collection: (name: string) => ({
      find: (filter: Doc = {}) => ({
        toArray: async () => getRows(name).filter((d) => matches(d, filter)),
      }),
      insertOne: async (doc: Doc) => {
        const rows = getRows(name);
        if ("_id" in doc && rows.some((r) => r._id === doc._id)) {
          throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
        }
        rows.push({ ...doc });
        return { acknowledged: true };
      },
      findOneAndUpdate: async (
        filter: Doc,
        update: { $set?: Doc },
        options?: { upsert?: boolean },
      ) => {
        const rows = getRows(name);
        const idx = rows.findIndex((d) => matches(d, filter));
        if (idx !== -1) {
          rows[idx] = { ...rows[idx], ...(update.$set ?? {}) };
          return rows[idx];
        }
        if (options?.upsert) {
          const newDoc: Doc = {
            ...(typeof filter._id === "string" ? { _id: filter._id } : {}),
            ...(update.$set ?? {}),
          };
          if ("_id" in newDoc && rows.some((r) => r._id === newDoc._id)) {
            throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
          }
          rows.push(newDoc);
          return newDoc;
        }
        return null;
      },
      deleteOne: async (filter: Doc) => {
        const rows = getRows(name);
        const idx = rows.findIndex((d) => matches(d, filter));
        if (idx === -1) return { deletedCount: 0 };
        rows.splice(idx, 1);
        return { deletedCount: 1 };
      },
      updateMany: async () => ({ modifiedCount: 0, matchedCount: 0 }),
      deleteMany: async (filter: Doc) => {
        const rows = getRows(name);
        const before = rows.length;
        const kept = rows.filter((d) => !matches(d, filter));
        rows.splice(0, rows.length, ...kept);
        return { deletedCount: before - kept.length };
      },
      // Only the `{ $group: { _id: "$field" } }` stage the migrations use.
      aggregate: (pipeline: { $group: { _id: string } }[]) => {
        const field = pipeline[0]!.$group._id.slice(1);
        const seen = new Map<string, unknown>();
        for (const d of getRows(name)) seen.set(String(d[field]), d[field]);
        return (async function* () {
          for (const _id of seen.values()) yield { _id };
        })();
      },
    }),
  };

  return {
    db: db as unknown as Db,
    getRows,
  };
}

describe("migration runner", () => {
  it("defaults to dry run without calling up() or writing records", async () => {
    const { db, getRows } = createMemoryDb();
    const up = vi.fn(async () => {});
    const logs: string[] = [];

    const result = await runMigrations({
      db,
      migrations: [{ id: "0001-init", up }],
      log: (m) => logs.push(m),
    });

    expect(result).toEqual({
      dryRun: true,
      applied: [],
      pending: ["0001-init"],
      skipped: [],
    });
    expect(up).not.toHaveBeenCalled();
    expect(getRows("migrations")).toHaveLength(0);
    expect(getRows("migration_locks")).toHaveLength(0);
    expect(logs.join("\n")).toContain("0001-init");
  });

  it("applies pending migrations in numbered order and records { id, appliedAt }", async () => {
    const { db, getRows } = createMemoryDb();
    const order: string[] = [];
    const fixedNow = new Date("2026-12-02T12:00:00Z");

    const migrations: Migration[] = [
      {
        id: "0003-third",
        up: async () => {
          order.push("0003-third");
        },
      },
      {
        id: "0001-first",
        up: async () => {
          order.push("0001-first");
        },
      },
      {
        id: "0002-second",
        up: async () => {
          order.push("0002-second");
        },
      },
    ];

    const result = await runMigrations({
      db,
      apply: true,
      migrations,
      now: () => fixedNow,
      log: () => {},
    });

    expect(order).toEqual(["0001-first", "0002-second", "0003-third"]);
    expect(result).toEqual({
      dryRun: false,
      applied: ["0001-first", "0002-second", "0003-third"],
      pending: [],
      skipped: [],
    });
    expect(getRows("migrations")).toEqual([
      { id: "0001-first", appliedAt: fixedNow },
      { id: "0002-second", appliedAt: fixedNow },
      { id: "0003-third", appliedAt: fixedNow },
    ]);
  });

  it("is idempotent: a migration runs once even if the command is repeated", async () => {
    const { db } = createMemoryDb();
    const firstUp = vi.fn(async () => {});
    const secondUp = vi.fn(async () => {});

    await runMigrations({
      db,
      apply: true,
      migrations: [{ id: "0001-first", up: firstUp }],
      log: () => {},
    });

    const repeat = await runMigrations({
      db,
      apply: true,
      migrations: [
        { id: "0001-first", up: firstUp },
        { id: "0002-second", up: secondUp },
      ],
      log: () => {},
    });

    expect(firstUp).toHaveBeenCalledTimes(1);
    expect(secondUp).toHaveBeenCalledTimes(1);
    expect(repeat).toEqual({
      dryRun: false,
      applied: ["0002-second"],
      pending: [],
      skipped: ["0001-first"],
    });
  });

  it("stops on failure, reports which migration failed, and releases the lock", async () => {
    const { db, getRows } = createMemoryDb();
    const thirdUp = vi.fn(async () => {});

    const migrations: Migration[] = [
      { id: "0001-ok", up: async () => {} },
      {
        id: "0002-boom",
        up: async () => {
          throw new Error("bad data");
        },
      },
      { id: "0003-after", up: thirdUp },
    ];

    await expect(
      runMigrations({ db, apply: true, migrations, log: () => {} }),
    ).rejects.toMatchObject({
      name: "MigrationFailedError",
      migrationId: "0002-boom",
      message: expect.stringContaining("0002-boom"),
    });

    expect(thirdUp).not.toHaveBeenCalled();
    expect(getRows("migrations").map((r) => r.id)).toEqual(["0001-ok"]);
    expect(getRows("migration_locks")).toHaveLength(0);
  });

  it("refuses to run when an unexpired lock exists, and takes over an expired lock", async () => {
    const { db, getRows } = createMemoryDb();
    const now = new Date("2026-12-02T12:00:00Z");

    getRows("migration_locks").push({
      _id: "migration-lock",
      lockedAt: new Date("2026-12-02T11:55:00Z"),
      expiresAt: new Date("2026-12-02T12:05:00Z"),
      owner: "other-process",
    });

    const up = vi.fn(async () => {});
    await expect(
      runMigrations({
        db,
        apply: true,
        migrations: [{ id: "0001-init", up }],
        now: () => now,
        log: () => {},
      }),
    ).rejects.toBeInstanceOf(MigrationLockError);
    expect(up).not.toHaveBeenCalled();

    // Advance clock past lock expiry.
    const afterExpiry = new Date("2026-12-02T12:06:00Z");
    const result = await runMigrations({
      db,
      apply: true,
      migrations: [{ id: "0001-init", up }],
      now: () => afterExpiry,
      log: () => {},
    });

    expect(up).toHaveBeenCalledTimes(1);
    expect(result.applied).toEqual(["0001-init"]);
    expect(getRows("migration_locks")).toHaveLength(0);
  });

  it("discovers numbered migration files in apps/api/src/migrations", async () => {
    const migrationsDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../migrations",
    );
    const loaded = await loadMigrations(migrationsDir);
    expect(loaded.map((m) => m.id)).toContain("0001-lowercase-usernames");
    expect(loaded.map((m) => m.id)).not.toContain("runner");
  });

  it("0001-lowercase-usernames updates non-lowercase usernames", async () => {
    const updateMany = vi.fn(async () => ({ modifiedCount: 2 }));
    const db = {
      collection: vi.fn(() => ({ updateMany })),
    } as unknown as Db;

    await lowercaseUsernamesUp(db);

    expect(db.collection).toHaveBeenCalledWith("users");
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it("applies 0001-lowercase-usernames once through assertMigrationIdempotent", async () => {
    const { db } = createMemoryDb();
    await assertMigrationIdempotent(db, {
      id: "0001-lowercase-usernames",
      up: lowercaseUsernamesUp,
    });
  });

  it("0002-remove-orphan-post-views deletes only the views of posts that are gone", async () => {
    const { db, getRows } = createMemoryDb();
    const kept = "post-kept";
    getRows("posts").push({ _id: kept });
    getRows("postviews").push(
      { post: kept, viewer: "a", day: "2026-12-01" },
      { post: "post-deleted", viewer: "a", day: "2026-12-01" },
      { post: "post-deleted", viewer: "b", day: "2026-12-02" },
    );

    await assertMigrationIdempotent(db, {
      id: "0002-remove-orphan-post-views",
      up: removeOrphanPostViewsUp,
    });

    expect(getRows("postviews")).toEqual([{ post: kept, viewer: "a", day: "2026-12-01" }]);
    // Nothing left to delete: running up() again changes nothing.
    await removeOrphanPostViewsUp(db);
    expect(getRows("postviews")).toHaveLength(1);
  });
});
