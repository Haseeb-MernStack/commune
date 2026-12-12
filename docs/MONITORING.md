# Monitoring

Three layers, all built in. None needs a paid service.

## 1. Health checks

| URL | Meaning |
| --- | --- |
| `/api/health` | The API process is up (no database check) |
| `/api/health/ready` | The database answers. `200 {"status":"ok"}` or `503 {"status":"degraded"}` |

Neither reveals versions, settings or paths. Point an uptime monitor at the **ready** URL:
`https://commune-mu.vercel.app/api/health/ready`.

When the database is down, API requests fail fast with 503
`{"code":"DATABASE_UNAVAILABLE"}` and a `Retry-After: 5` header, instead of
waiting for the 8s server-selection timeout. The health endpoints still answer:
`/api/health` stays 200, and `/api/health/ready` answers `503` with
`{"status":"degraded","database":"down"}`.

### Automatic uptime check (built in)

`.github/workflows/uptime.yml` checks every 15 minutes: the website (through the rewrite to the
API), the API directly and, if you set it, the realtime service. Each check is tried three times,
so a cold start is not reported as an outage. When something is down it opens a GitHub issue
titled **Site is down** with the label `incident`, and GitHub emails you. When everything answers
again the issue closes by itself.

Change the addresses, or add the realtime service, under **Settings → Secrets and variables →
Actions → Variables**:

| Variable | Default |
| --- | --- |
| `SITE_URL` | `https://commune-mu.vercel.app` |
| `API_URL` | `https://commune-8im5.vercel.app` |
| `REALTIME_URL` | not checked until you set it (`https://<your-service>.onrender.com`) |

Make sure **Watch** on the repository sends you email (Watch → Custom → Issues), so the alert
reaches you. Limits: GitHub may delay scheduled runs by several minutes, and it turns scheduled
workflows off after 60 days without any repository activity. If you want checks every minute or
a phone alert, add UptimeRobot or Better Stack (both have free plans) on the same ready URL.

## 2. Error tracking

- **Request IDs:** every API request receives an ID attached to `req.id`, logged with Pino, and
  returned in the `X-Request-Id` response header (visible in browser DevTools under Network →
  Response Headers, or in the JSON body of 5xx responses as `requestId`). If a client sends an
  incoming `X-Request-Id` header, it is reused only when it is a single string of 1–64 ASCII
  letters, numbers or hyphens (`[a-zA-Z0-9-]`); missing, empty, oversized, ambiguous or malformed
  values are replaced with a fresh UUID v4 and never echoed.
- **API:** every unexpected 500 is recorded (message, short stack, route, latest `requestId`). The
  JSON response for 5xx errors contains `requestId`, matching the `X-Request-Id` header and the
  server log (`req.id` / `requestId`), so a user's report can be matched to the exact log line and
  error tracker record.
- **Browser:** uncaught errors, unhandled promise rejections and React render crashes are sent to
  `POST /api/client-errors`. Noise from the visitor's network, browser extensions and
  `ResizeObserver` is ignored; at most 5 different errors are sent per visit.
- Errors are grouped by fingerprint (the same bug for different ids or request IDs is one line
  with a counter; for repeated API errors, `requestId` keeps the latest associated request ID).
  Tokens, emails and query strings are removed before storing. Rows are deleted 30 days after
  they last happened, and the table is capped at 2000 kinds of error.

View them in the app: **Admin → Errors**. Press **Mark as fixed**; if the same error appears
again it is reopened.

## 3. Alerts

The first time a **new** kind of error appears, an email goes to `ALERT_EMAIL` (or
`CONTACT_EMAIL` when empty). Needs `RESEND_API_KEY`. At most 5 alert emails per hour per server
instance, so an outage cannot flood your inbox.

## Stale tabs after a deploy

When you deploy, a tab that was already open can ask for page files that no longer exist. The app
detects this and reloads once automatically instead of showing a blank page.

## Also useful (outside the code)

- **Vercel → Logs** for the API project: search for a `requestId` from a user report.
- **Vercel → Settings → Notifications:** turn on failed-deployment emails.
- **MongoDB Atlas → Alerts:** turn on connection and storage alerts.
- **Resend / Lemon Squeezy / Cloudinary:** each has its own dashboard of failed deliveries,
  payments and uploads.

## Limits

This is a lightweight tracker: no source maps (production builds ship none), no performance
traces, no user sessions. If the site grows, add Sentry later; the report call sites
(`apps/web/src/lib/report.ts` and `apps/api/src/services/errorTracker.ts`) are the two places
to change.
