# Testing

How to run every kind of test in commune, and what each CI check does.

## Before you start

```bash
npm install
```

Node.js 22+ is required (see `.nvmrc`). The API and end-to-end tests need
MongoDB:

```bash
docker compose up -d mongo
```

The unit tests do not need a database.

## Unit and component tests

The API and realtime tests run with Vitest, and the web app has Vitest
component tests too.

Run everything from the repository root:

```bash
npm test
```

Run an individual workspace suite from the repository root:

```bash
npm test -w @commune/api
npm test -w @commune/realtime
npm test -w @commune/web
```

Run a single test file. From the repository root:

```bash
npm run test -w @commune/api -- src/routes/auth.test.ts
```

From `apps/web`:

```bash
npx vitest run src/lib/time.test.ts
```

Watch mode (re-runs on save) works from any workspace that uses Vitest:

```bash
npx vitest
```

## End-to-end tests

Playwright drives a real browser against the real API and a separate
`commune_e2e` database. The tests live in `e2e/`. See
[docs/DEVELOPMENT.md](DEVELOPMENT.md) for setup.

```bash
docker compose up -d mongo   # the tests need MongoDB
npx playwright install chromium   # once
npm run e2e                    # or: npx playwright test
npx playwright test --ui       # watch it step by step
```

Keep end-to-end tests few and stable: one test that proves a visitor can
join, post, sign out and sign back in.

## Query plan tests

Most API tests use mocked models, so they cannot notice a missing or wrongly ordered index. The tests in `apps/api/src/integration/` run the hottest queries against a real MongoDB with the real indexes (built from the schemas), insert a few thousand documents, and check with `explain("executionStats")` that each query uses an index, does not sort in memory, and does not examine many more documents than it returns. If someone removes or reorders an index, the matching test fails with a message such as `Query plan problem in "profile posts": it reads the whole collection (COLLSCAN): an index is missing or unusable. Stages: LIMIT > FETCH > COLLSCAN.`

Run them locally with a MongoDB on your machine (`docker compose up -d mongo`, or any local `mongod`):

```bash
QUERY_PLAN_MONGODB_URI=mongodb://localhost:27017 npm run test:integration -w @commune/api
```

(In PowerShell: `$env:QUERY_PLAN_MONGODB_URI="mongodb://localhost:27017"` first.) The tests use their own temporary database and delete it afterwards. Without the variable they are skipped, and they are not part of `npm test`. In CI they run in `.github/workflows/query-plans.yml` on changes to models, controllers and services, and weekly.

To add a query:

1. Copy the query exactly as the controller builds it (same filter, sort and limit).
2. Add a test in `queryPlans.integration.ts` that calls `expectIndexScan("name", await explain(query), { maxDocsExamined })`. Set the limit close to the page size; a few extra documents are fine when a filter is applied after the index.
3. Add seed documents for any field the query touches, with raw inserts (they skip validation).
4. Temporarily drop the index in the schema and check that the test fails with a readable message.

## CI checks

CI runs on every push to `main` and every pull request.

| Check | Workflow | What it does | Reproduce locally |
| --- | --- | --- | --- |
| Typecheck | `.github/workflows/ci.yml` | `npm run typecheck` — TypeScript check for shared, api, web and realtime | `npm run typecheck` |
| Tests | `.github/workflows/ci.yml` | `npm test` — API, realtime and web Vitest suites | `npm test` |
| Build | `.github/workflows/ci.yml` | `npm run build` — production build of api, web and realtime | `npm run build` |
| Lint | `.github/workflows/quality.yml` | `npm run lint` — ESLint, blocks merging | `npm run lint` |
| Format | `.github/workflows/quality.yml` | `npm run format:check` — Prettier check, reports only for now | `npm run format:check` |
| Browser tests | `.github/workflows/e2e.yml` | `npx playwright test` against MongoDB and Chromium, reports only for now | `npm run e2e` |
| Query plans | `.github/workflows/query-plans.yml` | `npm run test:integration -w @commune/api` against a real MongoDB, not required | see above |
| Security | `.github/workflows/codeql.yml`, `.github/workflows/scorecard.yml` | CodeQL and OpenSSF Scorecard scans | — |

Fix formatting with `npm run format` before opening a pull request.

## My test fails only in CI

- Run the exact command CI runs (see the table above) instead of a
  workspace shortcut. `npm test` from the root covers all three suites.
- Make sure MongoDB is running for the API and end-to-end tests:
  `docker compose up -d mongo`. The API unit tests mock the models and
  need no database.
- Use Node.js 22, the version CI uses. Check with `node --version`.
- For browser tests, download the CI report: the end-to-end workflow uploads
  the Playwright report and test results (screenshots and a trace) when a
  run fails.
