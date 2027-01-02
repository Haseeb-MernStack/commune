# Contributing to Commune

Thanks for helping out.
New to open source? Start with the [first-contribution walkthrough](docs/FIRST_CONTRIBUTION.md).

1. Fork the repo and create a branch: `git checkout -b feat/short-description`
2. Use Node.js 22 (`nvm use` reads `.nvmrc`), then `npm install` and `npm run dev`
3. Keep changes focused. Add or update tests for backend logic.
4. Run `npm run typecheck`, `npm test` and `npm run lint` before opening a pull request. `npm run format` tidies the formatting. See [docs/TESTING.md](docs/TESTING.md) for how to run every kind of test. If your change moves existing data, follow [docs/MIGRATIONS.md](docs/MIGRATIONS.md).
5. Open a PR describing what changed and why. The pull request template lists what to check.

### API integration tests

With a local MongoDB 7 running, run the API flows and query plans from the repository root:

```sh
QUERY_PLAN_MONGODB_URI=mongodb://127.0.0.1:27017 npm run test:integration -w @commune/api
```

The Query plans CI job runs this command against its MongoDB service. Each file creates and drops its own randomly named database. Without the variable these suites skip. They run separately from `npm test`.

The flows exercise registration, login, account deletion, posts, comments, likes, follows, messages and blocking through the HTTP API. To add another suite under `apps/api/src/integration/`, use `describe.skipIf(!mongoUri)` and call `useTestDatabase()` before registering any seed hooks, as in `flows.integration.ts`.

### Draft pull requests

Open a pull request as a **draft** only while the work is still in progress. Drafts are not reviewed. When the checks pass and you are happy with it, click **Ready for review**.

To keep the list easy to follow for new contributors, a draft or a pull request with failing checks and no activity for 7 days is closed with a note. Closing never loses your work: you can reopen it at any time.

## Pre-commit hook

`npm install` sets up a Git hook (husky) that runs Prettier and ESLint on the files you staged, every time you commit, and fixes what it can. If it reports an error it cannot fix, correct it and commit again. The hook does nothing when the `CI` environment variable is set. In an emergency you can skip it with `git commit --no-verify`, but CI will still check your pull request.

## Issue labels

Pick an issue by its labels. Start with `good first issue`, comment on the issue to claim it, and ask questions in the issue. Every label in the repo is listed below.

- `good first issue` — A good first task for a new contributor. Start here.
- `help wanted` — The maintainers would like help with this issue.
- `bug` — Something isn't working.
- `enhancement` — A new feature or request.
- `documentation` — Improvements or additions to documentation.
- `question` — Further information is requested.
- `accessibility` — A barrier affecting people with disabilities.
- `performance` — Something is slow or uses too many resources.
- `security` — A security weakness. Report it privately as described in [SECURITY.md](SECURITY.md); do not discuss it in public.
- `incident` — The site is down.
- `api` — Work in the API app (`apps/api`).
- `web` — Work in the web app (`apps/web`).
- `realtime` — Work in the realtime service (`apps/realtime`).
- `shared` — Work in the shared package (`packages/shared`).
- `docs` — Documentation files (`docs/**` and any `*.md` file).
- `ci` — Continuous integration, GitHub Actions workflows, or deploy config (`.github/**`, `render.yaml`).
- `tests` — Pull requests that touch test files (added automatically).
- `testing` — Issues about testing. (The `tests` label is added automatically to pull requests that change test files.)
- `javascript` — Pull requests that update JavaScript code.
- `github_actions` — Pull requests that update GitHub Actions code.
- `dependencies` — Pull requests that update a dependency file.
- `duplicate` — This issue or pull request already exists.
- `invalid` — This doesn't seem right.
- `wontfix` — This will not be worked on.
- `autorelease: pending` — Added automatically to pull requests included in a pending release (release-please); do not add it by hand.

## Conventions

- TypeScript strict mode everywhere.
- Validation schemas live in `packages/shared` so web and API stay in sync.
- Follow the [contributor security checklist](docs/SECURITY_CHECKLIST.md) for input validation, ownership checks, logging, and helpers.
- Controllers stay thin; business logic goes in `apps/api/src/services`.
- - Adding a model? Follow the [new-model checklist](docs/DATABASE.md#adding-a-new-model) in the database guide.
- Pull request titles follow Conventional Commits (`feat: add hashtags`, `fix(api): stop duplicates`). They become the commit message and drive the changelog and version number; a check enforces it. See [docs/RELEASING.md](docs/RELEASING.md).
- If you add, remove, or update a dependency in any `package.json`, commit the updated `package-lock.json` — CI uses `npm ci` and fails if they disagree.

- Read the [architecture decision records](docs/adr/README.md) before changing a boundary; a pull request that changes a boundary should add or update a record.

## Community

Be kind and constructive. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). For help, see [SUPPORT.md](SUPPORT.md).

## Reporting security issues

Please do not open a public issue. Use GitHub's private reporting as described in [SECURITY.md](SECURITY.md).
