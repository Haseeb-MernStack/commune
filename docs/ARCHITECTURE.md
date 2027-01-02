# Architecture

## System diagram

```mermaid
flowchart LR
    Web["Web app<br/>apps/web"]
    API["API<br/>apps/api"]
    RT["Realtime server<br/>apps/realtime - Socket.IO"]
    DB[(MongoDB)]
    Cloud["Cloudinary"]
    Resend["Resend"]
    Lemon["Lemon Squeezy"]
    Web -->|"REST /api"| API
    Web -->|"WebSocket"| RT
    API --> DB
    API --> Cloud
    API --> Resend
    API --> Lemon
    API -->|"POST /internal/emit"| RT
    RT -->|"membership check"| API
```

**How a request travels:** the web app calls the API over REST (`/api`); the API validates the request, reads or writes MongoDB, and uses Cloudinary, Resend and Lemon Squeezy.

**How a live message travels:** the browser sends a message to the API over REST; the API saves it in MongoDB, then pushes it to the realtime server (`POST /internal/emit`); the realtime server delivers it over WebSocket. See `docs/REALTIME.md`.

## Overview

Commune is an npm-workspaces monorepo with three packages:

- `packages/shared`: Zod schemas and DTO types. Both apps import from here so request
  validation and response shapes never drift apart.
- `apps/api`: Express + Mongoose REST API.
- `apps/web`: React + Vite single-page app.

## Decisions

The reasoning behind the decisions that shape this project is written down in
[architecture decision records](adr/README.md). Read them before changing a
boundary.

## Auth flow

1. `POST /api/auth/register` or `/login` returns `{ user, accessToken }` and sets an
   httpOnly `commune_rt` cookie scoped to `/api/auth`.
2. The web app keeps the access token in memory only and sends it as a Bearer token.
3. On a 401 the client calls `POST /api/auth/refresh`. The refresh token is rotated on
   every use: the old one is deleted and a new one issued.
4. Refresh tokens are random strings; only their SHA-256 hash is stored in MongoDB, with a
   TTL index that removes expired records automatically.

## API

| Method | Path                      | Auth | Description               |
| ------ | ------------------------- | ---- | ------------------------- |
| GET    | /api/health               | no   | Liveness check            |
| POST   | /api/auth/register        | no   | Create account            |
| POST   | /api/auth/login           | no   | Log in                    |
| POST   | /api/auth/refresh         | cookie | Rotate session          |
| POST   | /api/auth/logout          | cookie | End session             |
| POST   | /api/posts/:id/report     | yes  | Report a post (once per user) |
| GET    | /api/admin/reports?status | admin | Report queue (open, resolved, dismissed) |
| POST   | /api/admin/reports/:id/dismiss | admin | Dismiss a report      |
| POST   | /api/admin/reports/:id/resolve | admin | Remove the post, optionally suspend its author |
| POST   | /api/admin/users/:username/ban | admin | Suspend a user, optionally deleting their posts |
| POST   | /api/admin/users/:username/unban | admin | Lift a suspension   |
| POST   | /api/uploads              | yes  | Upload one image (multipart field `file`) |
| GET    | /uploads/:file            | no   | Serve an uploaded image   |
| GET    | /api/users/me             | yes  | Current user              |
| PATCH  | /api/users/me             | yes  | Update own bio            |
| GET    | /api/users/:username      | yes  | Profile with follow counts |
| GET    | /api/users/:username/posts | yes | A user's posts (paginated) |
| POST   | /api/users/:username/follow | yes | Toggle follow            |
| GET    | /api/notifications        | yes  | Latest 30 notifications   |
| GET    | /api/me/counts            | yes  | Unread notification and conversation badge counts |
| POST   | /api/me/password          | yes  | Change the password, ends the other sessions |
| GET    | /api/notifications/unread-count | yes | Deprecated single unread count (older tabs) |
| POST   | /api/notifications/read   | yes  | Mark all as read          |
| GET    | /api/posts?cursor&limit   | yes  | Cursor-paginated feed     |
| POST   | /api/posts                | yes  | Create post               |
| GET    | /api/posts/:id            | yes  | Single post               |
| DELETE | /api/posts/:id            | yes  | Delete own post           |
| POST   | /api/posts/:id/like       | yes  | Toggle like               |
| GET    | /api/posts/:id/comments?cursor&limit | yes | Cursor-paginated comments |
| POST   | /api/posts/:id/comments   | yes  | Add comment               |
### Trending posts

`GET /api/public/posts/trending` returns the free posts from the last 24 hours, highest
score first. The score is `(likeCount + 2 * commentCount) / (1 + ageInHours)`, so a comment
counts twice as much as a like and older posts decay. Paid posts and posts from suspended
accounts are excluded, `Post.createdAt` is indexed for the 24-hour window, and the
response is cached for 60 seconds (`Cache-Control: public, max-age=60`).

## Data model

- **User**: username (case-insensitive unique), email (unique), passwordHash, bio
- **Post**: author, content, likeCount, commentCount
- **Comment**: post, author, content
- **Like**: post, user (unique pair)
- **RefreshToken**: user, tokenHash, expiresAt (TTL)
- **Follow**: follower, following (unique pair). Follower counts are computed with
  `countDocuments`, so they can never drift out of sync.
- **Notification**: user (recipient), actor, type (`like` | `comment` | `follow`), post, read.
  Likes and follows are upserted so like/unlike toggling does not spam the recipient.

## Feeds

`GET /api/posts?feed=all|following`. The following feed returns posts from people you follow
plus your own, using the same cursor pagination as the main feed.

## Notifications

The web app polls `/api/me/counts` for both the notifications and messages badges: every 30 seconds while realtime is disconnected, backing off when the counts are unchanged, and every 180 seconds while live updates are connected. The older single-count routes (`/api/notifications/unread-count` and `/api/messages/unread-count`) still work for tabs opened before the combined route existed. Opening the notifications page marks everything as read. Replacing polling with SSE or WebSockets is on the roadmap.

## Deployment notes

- Set `NODE_ENV=production` so the refresh cookie is `Secure`.
- Serve web and API under the same site (or configure `CLIENT_ORIGIN`) so cookies work.
- Run behind a reverse proxy; `trust proxy` is set to 1 for correct rate-limit IPs.
- What the two Vercel projects cost, what the edge caches and which routes make the most requests: [VERCEL.md](VERCEL.md).

## Image uploads

`POST /api/uploads` accepts one multipart `file` (max 5 MB) and returns `{ "url": "/uploads/<id>.<ext>" }`.
The client then sends that URL as `imageUrl` when creating a post, or as `avatarUrl` when updating
the profile.

Safety measures:

- Auth and the upload rate limit (30 per 15 minutes) run before the file is parsed.
- The file type is detected from its leading bytes (PNG, JPEG, GIF, WebP). The filename and the
  `Content-Type` header are never trusted. SVG and HTML are rejected.
- Files are stored under a random 128-bit name, never the client's filename, so there is no path
  traversal and names cannot be guessed.
- `imageUrl` / `avatarUrl` are validated against the exact `/uploads/<32 hex>.<ext>` shape, so
  posts cannot point at external URLs.
- Files are served with `X-Content-Type-Options: nosniff` and long-lived cache headers.
- Deleting a post, or replacing a profile photo, removes the file from disk, but only when no other
  post or profile still references it.

Known limitation: a file that is uploaded but never attached (for example the user picks a photo and
then abandons the composer) stays on disk. A scheduled cleanup of unreferenced files older than a
day is a good future addition.

### Storage

Files are stored on local disk in `UPLOAD_DIR` (a Docker volume in `docker-compose.yml`). All disk
access lives in `apps/api/src/services/uploadService.ts`. To use S3 or Cloudinary, replace
`saveImage` and `deleteUploadIfUnused` there and return the new URL. On a multi-server deployment you
must do this, because local disk is not shared between servers.

## Moderation

**Roles.** Every user is `user` or `admin`. The only way to become an admin is the command-line
script (`npm run make-admin -w @commune/api -- you@example.com`), so the role cannot be gained
through signup or any API.

**Reporting.** Any logged-in user can report someone else's post with a reason and optional details
(`POST /api/posts/:id/report`). A user can report a given post only once (unique index), cannot
report their own posts, and is limited to 10 reports per 15 minutes.

**Admin queue.** Admins see reports at `/admin`, filtered by Open, Resolved or Dismissed. For each
open report they can:

- **Dismiss:** close it, leaving the post up.
- **Remove post:** delete the post, its comments, likes, notifications and image. Every other open
  report about that post is closed too.
- **Remove post and suspend author:** the above, plus suspension.

Admins can also remove any post straight from the feed, and suspend or unsuspend users from their
profile pages.

**Suspension.** Suspending a user sets `banned`, deletes all of their refresh tokens (ending every
session) and optionally deletes all of their posts. Suspended users:

- cannot log in or refresh a session;
- are blocked from every write action (post, comment, like, follow, report, upload) immediately,
  even with a still-valid access token, because write routes run the `requireActive` middleware,
  which checks the database;
- can still read for up to the 15 minute lifetime of an access token they already hold.

Admins cannot suspend themselves or other admins.

**Middleware order.** Write routes run `requireAuth` (token check, no database), then rate limit and
validation, then `requireActive` (database lookup for suspension and role). Validating first means
malformed requests are rejected without a database query. Admin routes run `requireAdmin` right after
`requireActive`.

Known limitations: there is no appeal flow or moderation log yet, suspended users' posts stay visible
unless an admin removes them, and reports cover posts only (not comments or profiles).
