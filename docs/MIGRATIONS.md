# Database migrations

A migration changes data that already exists in MongoDB: backfilling a
field, normalising values, fixing bad rows, or moving data between
collections. Migrations live in `apps/api/src/migrations/` and run in
order, once each, through the runner in
`apps/api/src/migrations/runner.ts`. If this guide and the code disagree,
the code wins.

## When to write a migration

Write a migration when existing rows have to change:

- backfill a new field from data already stored on the row;
- normalise or fix values, for example lowercasing usernames;
- move data from one collection to another.

Do not write a migration for a change that only affects new rows: change
the model instead (see [Adding a new model](DATABASE.md#adding-a-new-model)
in the database guide). Do not edit a migration that has already been
applied; add a new one that fixes what the old one did.

## Adding a migration

1. Copy the template and give it the next number:

   ```sh
   cp apps/api/src/migrations/_template.ts.example apps/api/src/migrations/0002-short-name.ts
   ```

   The file name is the migration id: a four-digit number, one higher
   than the last migration, a hyphen, and a short kebab-case name, for
example `0002-short-name.ts`. The loader only loads files matching
   `/^\d+-.+\.(ts|js|mjs)$/`, excluding `.d.ts` and `.test.` files, and
   runs them sorted by id. A file named `_template.ts.example` does not
   match that pattern, so the template is never loaded as a migration.
2. Implement `up(db)` in the new file (see below).
3. Add a test that runs it through `assertMigrationIdempotent` (see
   [Testing a migration](#testing-a-migration)).
4. Run it as a dry run first, then apply it (see
   [Running migrations](#running-migrations)).

## The `up(db)` contract

A migration exports one function:

```ts
import type { Db } from "./runner.js";

export async function up(db: Db): Promise<void> {
  // Change rows with db.collection(...). No return value is needed.
}
```

`Db` is `mongoose.mongo.Db`, the raw MongoDB driver database — not a
Mongoose model. `up` runs once per database: after it succeeds, the
runner records its id in the `migrations` collection as
`{ id, appliedAt }`, and later runs skip it. If `up` throws, the
migration is not recorded, so fixing it and running again retries it.

## Worked example: `0001-lowercase-usernames`

`apps/api/src/migrations/0001-lowercase-usernames.ts` lowercases every
username that is not already lowercase:

```ts
import type { Db } from "./runner.js";

const notLowercase = { $expr: { $ne: ["$username", { $toLower: "$username" }] } };

export async function up(db: Db): Promise<void> {
  await db
    .collection("users")
    .updateMany(notLowercase, [{ $set: { username: { $toLower: "$username" } } }]);
}
```

The `$expr` filter only matches rows whose username is not already
lowercase, so running it a second time matches nothing and changes
nothing. That is the pattern to copy: guard the update so rows that are
already in the wanted state are left alone. Usernames were already
unique ignoring case, so lowercasing them cannot create a duplicate.

## Idempotence

A migration must be safe to run twice: the second run must change
nothing. Migrations can be re-run after a failure or an interrupted
deploy, so never assume `up` runs only once.

- Guard every write with a filter that only matches rows that still
  need the change, as in the example above.
- Prefer `$set` with a value computed from the row itself over blindly
  overwriting a field.
- Do not use `$inc`, `$push` or `insertOne` without a guard: a second
  run would count, append or insert the same thing again. If you must
  insert, check first that the row is not already there, or use a
  unique index and an upsert.
- Do not delete rows a later run would need to tell what it already did.

## Never import models

Inside a migration, use `db.collection("users")` and the raw driver
only. Never import a Mongoose model (for example `models/User.ts`):
models change over time, and a migration must keep doing exactly what
it did when it was written, even after the model has moved on. The same
applies to services and shared helpers — a migration should depend on
nothing that can change underneath it.

## Large updates

Do not load a whole collection into memory, and do not try to update
millions of rows in a single call. Work through the collection in
batches — for example by `_id` ranges — and keep each batch small
enough to finish quickly. Because the migration is idempotent, a run
that stops part-way through can simply be run again: rows already
fixed no longer match the filter, and the run continues where it left
off.

## Running migrations

From the repo root, a run without `--apply` is a dry run: it lists the
pending migrations and changes nothing.

```sh
npm run migrate -w @commune/api
npm run migrate -w @commune/api -- --apply
```

Applying a migration first takes a lock in the `migration_locks`
collection (`_id: "migration-lock"`), so two runs cannot apply at the
same time. If another migration is already running, the run fails with
`MigrationLockError: Another migration run is already in progress.`
The runner applies pending migrations in id order and records each one
in the `migrations` collection when it succeeds.

## After a failure

- If `up` throws, its id is not recorded and the lock is released.
  Fix the migration, then run the dry run and `--apply` again; the
  failed migration is retried from the start.
- If the process itself is killed while a migration is running, the
  lock is not released by the runner. It expires after 10 minutes
  (the lock's TTL). Wait for it to expire, then run again — do not
  delete the lock by hand while another run might still be applying.
- Never mark a migration as applied by hand, and never edit a
  migration that has already been applied. If its effect was wrong,
  write a new migration that corrects it.

## Testing a migration

Use the helper in `apps/api/src/tests/migration-helpers.ts`. It runs
the migration twice against the in-memory `Db` mock used in
`apps/api/src/tests/migrations.test.ts` and asserts that the first run
applies it and the second run skips it, so `up` runs exactly once:

```ts
import { assertMigrationIdempotent } from "./migration-helpers.js";
import { up as myMigrationUp } from "../migrations/0002-my-change.js";

test("0002-my-change is idempotent", async () => {
  const { db } = createMemoryDb();
  await assertMigrationIdempotent(db, {
    id: "0002-my-change",
    up: myMigrationUp,
  });
});
```

`createMemoryDb()` is the local mock in `migrations.test.ts`; it
returns `{ db, getRows }`, so pass its `db` — the helper takes the
`db` as a parameter so the test supplies the mock. The helper proves
the runner records the migration and skips it on a second run. It does
not re-run `up` itself, so writing an idempotent `up` (see
[Idempotence](#idempotence)) is still what keeps a re-run after a
failure safe. The worked example is the test for
`0001-lowercase-usernames` in `migrations.test.ts`.
