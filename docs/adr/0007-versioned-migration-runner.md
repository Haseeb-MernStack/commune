# 0007. Versioned migration runner

## Status

Accepted

## Context

Data that already exists has to change sometimes, and that change has to be
reviewable, repeatable, and run once.

## Decision

- Pending migrations in `apps/api/src/migrations/` run in numbered order and
  are recorded in the `migrations` collection, so each runs once.
- `npm run migrate` dry-runs: it lists pending migrations and writes nothing.
- `npm run migrate -- --apply` applies them, with an expiring lock against
  concurrent runs.
- The first migration is `0001-lowercase-usernames`.
- Per [Database](../DATABASE.md): to change data that already exists, write a
  migration instead of editing a model.
- A `_template.ts.example` exists for new migrations.

## Consequences

- Data changes are reviewable, repeatable and once-only.
- A bad migration still needs a new (reversing) migration.

## Alternatives considered

- Ad-hoc one-off scripts.
- Auto-migrate on boot.

## Links

- [Migrations](../MIGRATIONS.md)
- [Database](../DATABASE.md)
