# Deployment

Commune deploys as **two Vercel projects** from one repository, plus MongoDB Atlas and a few optional services.

```
Browser → web project (apps/web) ──/api/*, /uploads/* rewrite──► API project (apps/api) → MongoDB Atlas
```

## 1. MongoDB Atlas

1. Create a free cluster and a database user.
2. Network access: allow `0.0.0.0/0` (Vercel uses changing IPs).
3. Copy the connection string; it becomes `MONGODB_URI`.

## 2. API project

Import the repo in Vercel and set:

| Setting | Value |
| --- | --- |
| Root Directory | `apps/api` |
| Framework Preset | Other |
| Build Command | `npm run build:vercel` |
| Output Directory | `public` |

Settings live in `apps/api/vercel.json` (function `api/index.js`, `includeFiles: dist/**`, `maxDuration: 30`, rewrite `/(.*)` to `/api`).

Environment variables:

| Name | Value |
| --- | --- |
| `MONGODB_URI` | Atlas connection string |
| `JWT_ACCESS_SECRET` | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `CLIENT_ORIGIN` | Your web URL, no trailing slash |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `2` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Needed for image uploads |

Optional: `RESEND_API_KEY`, `EMAIL_FROM`, `LEMONSQUEEZY_*`, `PLATFORM_FEE_PERCENT`, `PLUS_FEE_PERCENT`, `PLUS_PRICE_LABEL`, `GOOGLE_CLIENT_ID`, `CONTACT_EMAIL`, `REQUIRE_VERIFIED_EMAIL`.

## 3. Web project

| Setting | Value |
| --- | --- |
| Root Directory | `apps/web` |
| Framework Preset | Vite |
| Install Command | `cd ../.. && npm install --include=dev` |

`apps/web/vercel.json` rewrites `/api/:path*` and `/uploads/:path*` to the API project URL. **Edit the destination** to your own API URL if you fork.

Do **not** set `VITE_API_URL` on the web project. Optional: `VITE_GOOGLE_CLIENT_ID`, `VITE_ADSENSE_CLIENT`, `VITE_ADSENSE_FEED_SLOT`. These are baked in at build time, so redeploy after changing them.

## 4. Optional services

- **Cloudinary**: create an account and copy cloud name, key and secret. Images upload straight from the browser using a signed ticket from `POST /api/uploads/sign`. See [UPLOADS.md](UPLOADS.md).
- **Resend**: verify a domain, set `RESEND_API_KEY` and `EMAIL_FROM`.
- **Lemon Squeezy**: create a store, a one-off product for paid posts and a recurring product for Plus. Add a webhook to `https://<api-domain>/api/webhooks/lemonsqueezy` (one endpoint serves paid posts and Plus; tick the order and subscription events) using the same `LEMONSQUEEZY_WEBHOOK_SECRET`.
- **Google sign-in**: create a Web OAuth client, add your web origin as an authorised JavaScript origin, set `GOOGLE_CLIENT_ID` (API) and `VITE_GOOGLE_CLIENT_ID` (web).
- **AdSense**: needs an approved site; set the two `VITE_ADSENSE_*` values.

## 5. First admin

Run locally with `MONGODB_URI` pointed at Atlas:

```bash
npm run make-admin -w @commune/api -- you@example.com
```

## Database migrations

Pending migrations in `apps/api/src/migrations/` run in numbered order and are recorded in the
`migrations` collection so each one runs once:

```bash
# Dry run: lists pending migrations. Nothing is written.
npm run migrate -w @commune/api

# Applies pending migrations in order (with an expiring lock to prevent concurrent runs).
npm run migrate -w @commune/api -- --apply
```

The first migration (`0001-lowercase-usernames`) lowers any older mixed-case usernames in place.
It cannot create a duplicate, because usernames were already unique ignoring case.

## Long-lived Node server (Docker, Render, VPS)

When running `@commune/api` as a standalone Node process (`npm run start -w @commune/api` via
`apps/api/src/server.ts`) behind a reverse proxy or load balancer, `applyServerTimeouts`
(`apps/api/src/config/serverTimeouts.ts`) sets these HTTP server timeouts on the created listener:

| Setting | Value | Why |
| --- | --- | --- |
| `keepAliveTimeout` | `65000` (65 s) | Stays above typical 60 s balancer idle timeouts so the proxy closes idle upstream connections before Node does, avoiding 502 errors caused by Node's 5 s default. |
| `headersTimeout` | `20000` (20 s) | Limits slow header reads while staying at or below `requestTimeout` (30 s) so Node enforces both deadlines directly without swapping them; idle keep-alive waits still use the 65 s `keepAliveTimeout`. |
| `requestTimeout` | `30000` (30 s) | Bounds how long Node waits for slow or stalled client requests instead of waiting the 300 s default, matching Vercel's `maxDuration: 30` and leaving room above `LONG_REQUEST_BUDGET_MS` (25 s). |

The same listener accepts at most 16 KB of request headers and 1,000 requests per connection; see
[Request size limits](SECURITY.md#request-size-limits).

Vercel serverless deployments (`apps/api/src/vercelHandler.ts`) do not call `.listen()` and are
unaffected.

## Which branches Vercel builds

Both `vercel.json` files switch off deployments of the release branch (`release-please--branches--main--components--commune`). The release pull request only changes the changelog and version numbers, and each push to it would start one build per project. On a plan that runs one build at a time those builds queue in front of the builds of `main`, and a queued build can end as "Canceled from the Vercel Dashboard". Vercel also skips a project on its own when a commit does not touch it ("Skipped - Not affected").

If a deployment of `main` shows as canceled, open it in the Vercel dashboard (the reason is at the top) and redeploy it from there. Merging several pull requests within a few minutes also cancels the older builds, because a newer commit replaces them.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Login works then logs out on refresh | `CLIENT_ORIGIN` wrong or has a trailing slash; web not using the `/api` rewrite |
| 500 on every API call | Missing `MONGODB_URI` or `JWT_ACCESS_SECRET`; Atlas network access blocks Vercel |
| Rate limit errors for everyone | `TRUST_PROXY` not set to `2` |
| Image upload fails | `CLOUDINARY_*` not set on the **API** project; or file over 4.5 MB through the fallback path |
| Build fails on shared package | Web install command must run from the repo root |
| Env change has no effect | Redeploy; `VITE_*` need a web rebuild |
| Payments do nothing | Webhook URL or secret mismatch in Lemon Squeezy |
