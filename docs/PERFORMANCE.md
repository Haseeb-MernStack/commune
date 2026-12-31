# Performance notes

What makes the first screen fast, and where to change it:

- **Session restore starts at page load.** `index.html` fires the session refresh, the news request and
  (for visitors) the public posts request before the app has downloaded; `src/lib/api.ts` takes those
  responses over. Browsers remember a session hint (`commune_session`) and the last profile
  (`commune_user`), so the left menu and feed shell appear instantly and the session is confirmed in the
  background. Logged-out visitors skip the check entirely.
- **Code splitting.** Only the feed and Explore pages are in the first download; every other page loads
  when opened (`React.lazy` in `App.tsx`). React, the router and React Query are separate cached files.
- **CDN caching.** `/api/news` and `/api/public/posts` send `s-maxage` so Vercel's edge can answer without
  waking the API. Every cached route, and what the rest costs on Vercel, is listed in [VERCEL.md](VERCEL.md).
- **Ads load last.** AdSense waits for the first scroll/tap/key press (or 8 seconds after load).
- **Layout stays still.** Placeholders for posts and news, `content-visibility` for long feeds.
- **SEO.** `robots.txt`, `sitemap.xml` (update the domain in both when you add a custom domain), a canonical
  link and a title per page.

Measure with Lighthouse in an incognito window, mobile mode, on the deployed site (not localhost).

## Finding slow interactions

"Interaction to Next Paint" (INP) says a click felt slow, not why. A small share of visitors report their slowest interaction of a page view, and Chromium browsers add the scripts that were running at that moment (Long Animation Frames).

- **What is sent**, once when the page is hidden: the route pattern (`/posts/:id`, never the real address or query string), the element as a tag plus at most one `data-testid`, `data-action` or `data-component` attribute (never its text), the duration, and up to three scripts with their address (no query string), function name and duration. No account, no cookies, no page content.
- **Who sends it**: only production builds, only page views picked by `VITE_VITALS_SAMPLE_RATE` (default `0.05`, which is 5 percent; `0` turns it off), and only when the interaction took 200 ms or more. Other browsers send the interaction without scripts.
- **Where to read it**: Admin, Errors tab, "Slowest interactions, last 24 hours". Reports are kept for seven days.
- **Fixing one**: find the function in the list, open it in the source (build the app with source maps locally if the name is minified), and look at what the click handler does before the next paint. Typical fixes are moving work out of the handler, splitting a large state update, or deferring it with `startTransition`.
- **Tagging an element**: add `data-testid="…"` or `data-action="…"` to a button so it shows up by name instead of only as `button`.
- **Code**: `apps/web/src/lib/vitals.ts` (collector), `POST /api/vitals/slow-interactions` and `GET /api/admin/slow-interactions` (`monitorController.ts`).


## Lighthouse budgets in CI

The **Lighthouse** workflow builds the web app, serves it, and runs Lighthouse (mobile emulation, simulated throttling, three runs, median) on five pages: `/`, a post, a profile, `/login` and `/explore`. It runs on pull requests that touch `apps/web` and every Monday on `main`. It is not a required check yet.

- **Reading it**: open the run, then the job summary. The table shows score, LCP, CLS, TBT and JavaScript size per page; below it, a list shows any budget that was missed with the value and the limit. The full reports are in the `lighthouse-reports` artifact (open the `.html` files).
- **What is measured**: the built app served as static files, without an API. The post and profile pages therefore show their "not found" state, which measures the page shell and its JavaScript, not live data.
- **Budgets** are in `lighthouserc.json` (`assert`). They start loose (LCP 4.5 s, CLS 0.15, TBT 600 ms, 1 MB of JavaScript) so that only clear regressions fail. After a few runs on `main`, lower them to just above the typical values from the summary, and change them in the same pull request as any deliberate increase.
- **Running it locally**: `npm run build -w @commune/web`, then `npx @lhci/cli@0.15.1 autorun --config=./lighthouserc.json`.

## React provider render behaviour

The web app uses a small provider tree. The current provider audit found:

| Provider / store | Value stability | Behaviour |
|---|---|---|
| QueryClientProvider | Stable | Uses the shared QueryClient instance created in main.tsx. |
| AuthProvider | Memoised | Context value is memoised; callbacks use useCallback. It changes when user or loading state changes. |
| RealtimeProvider | No context value | Manages socket subscriptions in an effect keyed by userId and QueryClient. |
| Toast store | External store | useSyncExternalStore notifies subscribers when the toast list changes. |

Realtime notifications update React Query caches and do not directly update
unrelated React consumers. The render regression test
`apps/web/src/store/RealtimeProvider.renders.test.tsx` measures an unrelated
consumer at 1 render before and 1 render after the notification handler runs
(1 → 1, 0 additional renders). checks that an unrelated consumer's
render count remains unchanged when the notification handler runs.

No additional provider memoisation or context splitting was needed based on
the inspected implementation.

## Query cache policy

Each React Query family declares its `staleTime` and `gcTime` in `queryPolicy` (`apps/web/src/lib/queryKeys.ts`) instead of relying on one global 30-second default in `main.tsx`. Mutations still invalidate affected keys so a person's own edits are visible immediately.

| Family | `staleTime` | `gcTime` | How often it changes | Who changes it |
|---|---|---|---|---|
| `profile` | 5 min | 30 min | Rarely (bio, avatar, follower counts) | The person themselves (invalidated on edit/follow) |
| `privacy` | 5 min | 30 min | Rarely (account privacy flags) | The person themselves (invalidated on save) |
| `communities` | 2 min | 15 min | Occasionally (new communities, membership counts) | Any member / admin (invalidated on create/join/leave) |
| `news` | 10 min | 30 min | Every 10 min (matches API `s-maxage=600`) | Time / upstream feed |
| `publicPosts` | 1 min | 15 min | Moderate (public & trending feeds, edge-cached) | Other people / time |
| `suggestions` | 1 min | 15 min | Moderate (matches API 60s cache) | Other people / time (invalidated on follow) |
| `feed` | 30 sec | 15 min | Frequently (feeds, post detail, comments) | Other people / the person themselves |
| `notifications` | 0 | 15 min | Live via Socket.IO | Other people (invalidated on mark-read) |
| `conversations` | 0 | 15 min | Live via Socket.IO | Other people / the person themselves |
| `realtime` | 0 | 5 min | Live / account-sensitive (threads, unread badges, billing, tokens) | Other people / system |

## Photo processing runs in a worker

Choosing a photo shrinks it before upload (`prepareImage` in `apps/web/src/lib/images.ts`). In browsers that have `Worker`, `OffscreenCanvas` and `createImageBitmap`, decoding, resizing and encoding run in a Web Worker (`lib/imageWorker.ts`, its own chunk loaded the first time a photo is chosen), so typing and scrolling stay responsive while a large photo is processed. The worker is stopped after 30 seconds without work and when an upload is abandoned. Other browsers, and files the worker cannot decode, use the same code on the main thread (`lib/imageCore.ts` is shared). The output is the same: WebP (JPEG where WebP cannot be written), the same maximum size and quality, and no metadata, because the pixels are re-encoded.

## Fonts

- The body text uses the system font stack, so it needs no download and cannot shift.
- Headings, names and numbers use the variable font Bricolage Grotesque (weights 400 to 800 in one file, `font-display: swap`). The browser only downloads the script files a page's text needs.
- The built `index.html` preloads exactly one font file, the Latin file of that font (`src/vite/fontPreload.ts`, a small Vite plugin that finds the hashed file name in the build). The Latin Extended and Vietnamese files are not preloaded. Do not add more preloads: every one competes with the scripts and styles for the first requests.
- Not done yet: a metric-matched fallback (`size-adjust` and the ascent, descent and line gap overrides) for the heading font. The values have to be measured from the font file itself, so they should be added together with a before and after layout shift measurement.

## Pictures straight from the image host

By default a stored picture is requested from the API (`/uploads/<id>.jpg?w=800`), which answers
with a redirect to the image host, so the browser makes two requests and the first waits on the API.
Build the web app with `VITE_IMAGE_HOST` set to the host's delivery address (for Cloudinary,
`https://res.cloudinary.com/<cloud name>/image/upload`) and the browser asks the host directly.
`apps/web/src/lib/imageHost.ts` builds the same transformations as `imageTransform` in the API, so
sizes, face-centred avatars and automatic format stay the same. The `/uploads/` address keeps
working for old links, local disk storage and builds without the variable. The content security
policy and the preconnect hint already allow `res.cloudinary.com`.
