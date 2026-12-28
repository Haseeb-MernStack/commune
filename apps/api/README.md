# @commune/api

The Express and MongoDB REST API behind Commune. Everything is served under `/api`.

## Run it

Run these from the repository root. Copy `.env.example` to `.env` first and start MongoDB (`docker compose up -d mongo`). See [Getting started](../../README.md#getting-started).

| Command                                                 | What it does                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| `npm run dev -w @commune/api`                           | Start the API with reload on http://localhost:4000/api             |
| `npm run build -w @commune/api`                         | Bundle `src/server.ts` and `src/vercelHandler.ts` into `dist/`     |
| `npm run start -w @commune/api`                         | Run the built `dist/server.js`                                     |
| `npm run typecheck -w @commune/api`                     | TypeScript check                                                   |
| `npm test -w @commune/api`                              | Vitest and Supertest tests with mocked models (no database needed) |
| `npm run make-admin -w @commune/api -- you@example.com` | Make an existing account an admin                                  |

`npm run build:vercel` also writes `public/index.html`, which Vercel needs. `npm run migrate -w @commune/api` lists pending database migrations (add `-- --apply` to run them), see [docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md). `npm run counts:check -w @commune/api` reports posts with a wrong like or comment count (add `-- --fix` to repair them), see [docs/DATABASE.md](../../docs/DATABASE.md#wrong-like-and-comment-counts).

The API reads `.env` from the repository root. It needs `MONGODB_URI`, `CLIENT_ORIGIN` and a `JWT_ACCESS_SECRET` of 32 or more characters, and it exits with a list of problems if one is missing. `PORT` defaults to 4000. The optional variables are listed in `src/config/env.ts` and in the [root README](../../README.md#environment-variables).

## Where things live

- `src/server.ts` starts the server; `src/app.ts` builds the Express app
- `src/vercelHandler.ts` and `api/index.js` are the Vercel entry
- `src/routes/index.ts` lists every route
- `src/controllers/` thin request handlers, `src/services/` the business logic
- `src/models/` Mongoose models, `src/middleware/` auth, validation, rate limits, uploads
- `src/config/` environment, database and logger setup
- `src/scripts/` command-line scripts, `src/tests/` the tests

## More

[Architecture](../../docs/ARCHITECTURE.md) · [Database](../../docs/DATABASE.md) · [Testing](../../docs/TESTING.md) · [Deployment](../../docs/DEPLOYMENT.md) · [Real time](../../docs/REALTIME.md)
