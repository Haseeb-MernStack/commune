# @commune/web

The Commune web app: a React and Vite single-page app that works as an installable PWA.

## Run it

Run these from the repository root. Start the API first (see [Getting started](../../README.md#getting-started)).

| Command                             | What it does                                             |
| ----------------------------------- | -------------------------------------------------------- |
| `npm run dev -w @commune/web`       | Start Vite on http://localhost:5173                      |
| `npm run build -w @commune/web`     | Check `vercel.json`, type-check, then build into `dist/` |
| `npm run preview -w @commune/web`   | Serve the built `dist/` on http://localhost:4173         |
| `npm run typecheck -w @commune/web` | TypeScript check                                         |
| `npm test -w @commune/web`          | Vitest and Testing Library component tests (jsdom)       |

In development the app calls the API at `http://localhost:4000/api`. In a production build it always calls `/api` on its own domain, which `vercel.json` forwards to the API project. `VITE_*` values are baked in at build time. The app reads `VITE_API_URL` (development only), `VITE_REALTIME_URL`, `VITE_GOOGLE_CLIENT_ID`, `VITE_ADSENSE_CLIENT`, `VITE_ADSENSE_FEED_SLOT` and `VITE_CF_ANALYTICS_TOKEN`. See [Environment variables](../../README.md#environment-variables).

## Where things live

- `src/main.tsx` and `src/App.tsx` are the entry and the routes
- `src/pages/` one file per screen, `src/components/` shared UI
- `src/hooks/` TanStack Query hooks, `src/lib/` the API client, realtime, push, sound and helpers
- `src/store/` auth and realtime context, `src/styles/` CSS and design tokens
- `src/test/setup.ts` test setup; tests sit next to the code as `*.test.ts(x)`
- `public/` manifest, service worker (`sw.js`), offline page and sounds
- `scripts/` build-time checks, `vercel.json` headers and rewrites

## More

[Architecture](../../docs/ARCHITECTURE.md) · [Design](../../docs/DESIGN.md) · [Performance](../../docs/PERFORMANCE.md) · [Testing](../../docs/TESTING.md) · [Deployment](../../docs/DEPLOYMENT.md)
