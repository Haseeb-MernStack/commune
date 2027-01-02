# @commune/shared

The Zod schemas, DTO types and link helpers that the API and the web app both import, so request validation and response shapes stay in sync. It is TypeScript source only: there is no build output.

## Use it

Other workspaces depend on it as `@commune/shared` and import from `src/index.ts`. The web app resolves it straight from source in `vite.config.ts` and `vitest.config.ts`, and the API bundles it in at build time.

```ts
import { loginSchema } from "@commune/shared";
```

## Scripts

Run these from the repository root.

| Command                                | What it does                                                       |
| -------------------------------------- | ------------------------------------------------------------------ |
| `npm run typecheck -w @commune/shared` | TypeScript check                                                   |
| `npm run build -w @commune/shared`     | Runs the same check (`tsc --noEmit`), as there is nothing to build |

This package has no tests of its own. The API and web tests cover it, see [docs/TESTING.md](../../docs/TESTING.md).

## Where things live

- `src/index.ts` the Zod schemas and the DTO types, and it re-exports `links.ts`
- `src/links.ts` finds http and https links in plain text, so the web app can render them as links

Validation schemas live here so the web app and the API stay in sync, see [Conventions](../../CONTRIBUTING.md#conventions).

## More

[Architecture](../../docs/ARCHITECTURE.md) · [Testing](../../docs/TESTING.md)
