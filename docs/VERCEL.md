# Vercel limits and cost

Commune runs on two Vercel projects. This page explains how they fit together, what the edge caches, which settings change what a deploy costs, and which parts of the app make the most requests. It does not copy Vercel's numbers, because they change: check the current figures on Vercel's [limits](https://vercel.com/docs/limits), [Hobby plan](https://vercel.com/docs/plans/hobby) and [pricing](https://vercel.com/docs/pricing) pages.

## How the two projects fit together

| Project | Folder | What it serves |
| --- | --- | --- |
| Web | `apps/web` | The built single-page app (static files), plus the rewrites in `apps/web/vercel.json` |
| API | `apps/api` | One Vercel Function, `api/index.js`, that runs the whole Express app (`apps/api/vercel.json` rewrites every path to it) |

The realtime service (`apps/realtime`) does not run on Vercel; see [REALTIME.md](REALTIME.md).

The web app always calls `/api/...` on its own domain. `apps/web/vercel.json` rewrites `/api/:path*` and `/uploads/:path*` to the API project's URL (an [external rewrite](https://vercel.com/docs/routing/rewrites#rewrites-to-external-origins)), so the refresh cookie stays first-party. The cost of that is that **one browser call shows up in both projects**: the web project proxies it (a request and bandwidth there), and the API project receives it again and runs its function. When you read the Usage page, expect the API traffic to appear on both.

Two more rewrites in the web project send requests to the API:

- Link-preview crawlers (`facebookexternalhit`, `Twitterbot`, `Slackbot` and the others listed in `apps/web/vercel.json`) asking for `/posts/:id` or `/u/:username` go to `/api/share/...`.
- Every other path falls back to `/index.html`, which is a static file and never wakes the API.

Known AI crawlers get the static `ai-blocked.html` page instead, so they do not run the function either.

## What is cached, and for how long

Every `/api` response starts as `Cache-Control: no-store` (the `noStore` middleware in `apps/api/src/app.ts`), because most answers contain personal data. Only the routes below opt back in. `s-maxage` is what lets Vercel's [CDN cache](https://vercel.com/docs/caching/cdn-cache) answer without running the function; `max-age` is the browser's copy.

| Route | `Cache-Control` | Set in |
| --- | --- | --- |
| `GET /api/news` | `public, max-age=60, s-maxage=600, stale-while-revalidate=3600` | `controllers/newsController.ts` |
| `GET /api/public/posts` | `public, max-age=30, s-maxage=60, stale-while-revalidate=300` | `controllers/publicController.ts` |
| `GET /api/public/posts/trending` | `public, max-age=60, s-maxage=60, stale-while-revalidate=300` | `controllers/publicController.ts` |
| `GET /api/share/post/:id`, `GET /api/share/user/:username` | `public, max-age=300, s-maxage=600, stale-while-revalidate=3600` | `controllers/shareController.ts` |
| `GET /uploads/:file` (cloud storage) | `public, max-age=2592000, s-maxage=2592000, immutable` on a redirect to the image host | `app.ts` |

The public routes use `setPublicCache` (`apps/api/src/utils/publicCache.ts`), which also adds `Vary: Authorization` so a shared cache never answers a signed-in request with someone else's copy. Only use it on a route whose answer is the same for every viewer.

In the web project (`apps/web/vercel.json`), static files use the cache headers below. Everything else the browser asks the API for is not cached, so each call runs the function.

| File / Path | `Cache-Control` | Why |
| --- | --- | --- |
| `/index.html`, `/offline.html`, `/ai-blocked.html` | `public, max-age=0, must-revalidate` | HTML entry points must revalidate on every load so deploys take effect immediately |
| `/sw.js` | `public, max-age=0, must-revalidate` | Service worker must never be served stale when checking for updates |
| `/manifest.webmanifest` | `public, max-age=0, must-revalidate` | Web app manifest updates are picked up without waiting for a stale TTL |
| `/assets/*` | `public, max-age=31536000, immutable` | Content-hashed Vite build bundles never change at a given URL |
| `/sounds/*` | `public, max-age=604800` | Static notification audio files cached for one week |
| `/icons/*`, `/favicon.svg` | `public, max-age=31536000, stale-while-revalidate=86400` | Fixed-name app icons are reused on every visit, so they get a long cache with a day of stale-while-revalidate |
| `/og-default.jpg` | `public, max-age=604800, stale-while-revalidate=86400` | Default social preview image, cached for one week with a day of stale-while-revalidate |
| `/robots.txt`, `/sitemap.xml`, `/.well-known/security.txt` | `public, max-age=3600, stale-while-revalidate=86400` | Crawler and security metadata changes rarely, so revalidate hourly while serving stale for a day |

### Changing a cached file in `public/`

Files in `apps/web/public/` have fixed names, so browsers and the CDN keep their cached copy for the
`max-age` above. Do not overwrite a cached file in place when its contents change: a returning visitor
may keep the old version until the cache expires. Rename the file instead (for example
`icon-192-v2.png` or `og-default-2027.jpg`) and update the references:

- Icons and the favicon are referenced in `apps/web/index.html`,
  `apps/web/public/manifest.webmanifest` and `apps/web/public/sw.js`. Update both the `PRECACHE`
  list and the notification `icon`/`badge` paths in the service worker, and keep the old icon files
  available while older workers still reference them.
- The default social image is referenced by the `og:image` and `twitter:image` tags in
  `apps/web/index.html` and by `DEFAULT_IMAGE` in `apps/api/src/controllers/shareController.ts`
  for API-generated link previews.
- `robots.txt`, `sitemap.xml` and `.well-known/security.txt` are fetched by their well-known paths;
  their hourly cache expires quickly, but still update the content rather than relying on an
  immediate purge.

## Settings that change the cost

- **Region.** `apps/api/vercel.json` does not set `regions`, so the function runs in the project's default region. Put it close to the MongoDB Atlas cluster: every request that touches the database pays the round trip, and the time counts towards function duration. See [configuring regions](https://vercel.com/docs/functions/configuring-functions/region).
- **`maxDuration`.** The API function allows up to 30 seconds (`"maxDuration": 30` in `apps/api/vercel.json`). This is a ceiling, not a cost by itself, but a request that hangs until the limit is billed for the whole time. See [configuring maximum duration](https://vercel.com/docs/functions/configuring-functions/duration).
- **`s-maxage` and `stale-while-revalidate`.** These decide how often the CDN goes back to the function for the routes in the table above. Raising them on a public route saves invocations; adding them to a route that reads the viewer is a data leak.
- **Database connection reuse.** `apps/api/src/vercelHandler.ts` creates the Express app and the MongoDB connection once per warm instance. Cold starts pay for both, so do not add work to module load time without a reason. The few paths in `NO_DATABASE_PATHS` (same file) answer without waiting for the connection; add a path there only if its answer never depends on the database.

## What makes the most requests

These run on a timer in an open tab. React Query pauses them while the tab is in the background.

| What | Request | How often | Where |
| --- | --- | --- | --- |
| Open chat thread | `GET /api/messages/:id` | every 4 s, or every 60 s while the realtime socket is connected | `apps/web/src/hooks/useMessages.ts` (`useThread`) |
| Conversation list | `GET /api/messages` | every 15 s, or 120 s with the socket | `useMessages.ts` (`useConversations`) |
| Unread badges | `GET /api/me/counts` | every 30 s, or 180 s with the socket | `apps/web/src/hooks/useBadgeCounts.ts` (`useBadgeCounts`) |
| News panel | `GET /api/news` | every 5 minutes. Answered by the CDN for guests and signed-in tabs alike: `useNews` calls `api()` with `anonymous: true`, so no `Authorization` header is sent (Vercel never serves a request that has one from its cache) | `apps/web/src/hooks/useNews.ts` |
| Admin errors tab | `GET /api/admin/errors` | every 60 s, admins only | `apps/web/src/hooks/useErrors.ts` |
| Locked post after paying | `GET /api/posts/:id` | every 2 s until it unlocks | `apps/web/src/hooks/usePosts.ts` (`usePost`) |
| Plan after paying | `GET /api/billing` | every 2 s for up to a minute | `apps/web/src/hooks/useBilling.ts` |

So the realtime service is also a cost saver: when it is down, every signed-in tab polls several times more often, and the badge counts route alone can add a request every 30 seconds.

Two more sources of steady traffic:

- **Page load.** `apps/web/index.html` starts `/api/news?topic=top` on every page load, before the app has downloaded. What else it starts depends on the `commune_session` hint in `localStorage`:
  - hint `"0"` (the browser was last signed out): on `/` and `/explore` it also preloads `/api/public/posts`; on other paths, nothing more;
  - hint absent (a first visit, or cleared storage) or set: it starts `POST /api/auth/refresh` and skips the public-posts preload, even on `/` and `/explore`. So a guest's first visit costs a refresh call, and the posts come later from the app itself.

  The refresh call is never cached, so every page load by a signed-in user, and every guest's first visit, is at least one invocation.
- **Uptime checks.** `.github/workflows/uptime.yml` runs every 15 minutes and calls `/api/health/ready` through the web app and on the API directly. `/health/ready` also checks the database.

## Reading the Usage page

Open the team's **Usage** page in the Vercel dashboard and pick each project in turn (see [manage and optimize usage](https://vercel.com/docs/pricing/manage-and-optimize-usage)). When a graph jumps:

1. Check whether the jump is on both projects. API traffic counted on the web project too is expected (see above); a jump on the web project alone is static files or bandwidth.
2. Compare function invocations with the cache hit rate for the API project. A drop in hits on `/api/news` or `/api/public/posts` usually means a change to their `Cache-Control` or a new query parameter that splits the cache.
3. Look for a new timer in the web app (`refetchInterval` or `setInterval`) or a realtime outage, which makes every open tab poll faster.

## Checklist for a pull request that adds an endpoint or polling

- [ ] Is the answer the same for every viewer? If so, use `setPublicCache` with an `s-maxage`, and say why that duration is safe. If not, leave the default `no-store`.
- [ ] Does it need a database round trip on every call, or can it reuse a cached value (`services/cache.ts`, see [CACHE.md](CACHE.md))?
- [ ] Does it poll? Give the interval, make it slower while the realtime socket is connected (`isRealtimeConnected()`), and stop it when it is no longer needed.
- [ ] Is it called on page load? Every page load already costs at least one invocation for signed-in users; avoid adding another.
- [ ] Can it hang? Anything waiting on an outside service needs a timeout well under `maxDuration`.
