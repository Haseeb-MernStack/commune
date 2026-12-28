<div align="center">

<img src="docs/screenshots/hero.png" alt="Commune on desktop and mobile, light and dark" width="100%" />

# Commune

**An open-source community platform for the MERN stack. Posts, communities, live news, real-time messages, push notifications and creator payments, in one TypeScript monorepo.**

<a href="https://www.instagram.com/commune.open/"><img alt="Follow Commune on Instagram" src="https://img.shields.io/badge/Follow_%40commune.open-Instagram-E4405F?style=for-the-badge&logo=instagram&logoColor=white" /></a>
<a href="https://www.instagram.com/haseeb.mernstack/"><img alt="Follow Haseeb MernStack on Instagram" src="https://img.shields.io/badge/Follow_%40haseeb.mernstack-Instagram-C13584?style=for-the-badge&logo=instagram&logoColor=white" /></a>

**Building in public: follow the project and its maintainer on Instagram for release notes, behind-the-scenes builds and open-source tips.**

[**Live demo**](https://commune-mu.vercel.app) · [Documentation](docs/) · [Report a bug](https://github.com/Haseeb-MernStack/commune/issues) · [Request a feature](https://github.com/Haseeb-MernStack/commune/issues) · [Discord](https://discord.gg/qk2gfMaAf) · [Instagram](https://www.instagram.com/commune.open/) · [Maintainer](https://www.instagram.com/haseeb.mernstack/)

[![CI](https://github.com/Haseeb-MernStack/commune/actions/workflows/ci.yml/badge.svg)](https://github.com/Haseeb-MernStack/commune/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1b2559.svg)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ffb224.svg)](CONTRIBUTING.md)
[![Live](https://img.shields.io/badge/demo-online-2ea44f.svg)](https://commune-mu.vercel.app)
[![Discord](https://img.shields.io/badge/Discord-join_the_community-5865F2?logo=discord&logoColor=white)](https://discord.gg/qk2gfMaAf)
[![Stars](https://img.shields.io/github/stars/Haseeb-MernStack/commune?style=flat&logo=github&color=ffb224)](https://github.com/Haseeb-MernStack/commune/stargazers)
[![Forks](https://img.shields.io/github/forks/Haseeb-MernStack/commune?style=flat&logo=github&color=2d9cff)](https://github.com/Haseeb-MernStack/commune/network/members)
[![Contributors](https://img.shields.io/github/contributors/Haseeb-MernStack/commune?style=flat&color=2ea44f)](#contributors)
[![Last commit](https://img.shields.io/github/last-commit/Haseeb-MernStack/commune?style=flat&color=1b2559)](https://github.com/Haseeb-MernStack/commune/commits/main)

![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose_8-47A248?logo=mongodb&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-realtime-010101?logo=socketdotio&logoColor=white)
![TanStack Query](https://img.shields.io/badge/TanStack_Query-5-FF4154?logo=reactquery&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-validation-3E67B1)
![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)
![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Haseeb-MernStack/commune/badge)](https://scorecard.dev/viewer/?uri=github.com/Haseeb-MernStack/commune)

</div>

---

## Contents

- [Commune](#commune)
  - [Contents](#contents)
  - [Screenshots](#screenshots)
    - [Desktop](#desktop)
    - [Mobile](#mobile)
  - [Features](#features)
  - [Tech stack](#tech-stack)
  - [Architecture](#architecture)
  - [Getting started](#getting-started)
    - [Become an admin](#become-an-admin)
  - [Environment variables](#environment-variables)
  - [Scripts](#scripts)
  - [Testing and CI](#testing-and-ci)
  - [Security](#security)
  - [Monitoring](#monitoring)
  - [Deployment](#deployment)
  - [API overview](#api-overview)
  - [Roadmap](#roadmap)
  - [Documentation](#documentation)
  - [Community](#community)
  - [Contributing](#contributing)
  - [Contributors](#contributors)
  - [License](#license)

## Screenshots

> The images below are renders of the real stylesheet with sample data. Open the [live demo](https://commune-mu.vercel.app) to see the real thing.

### Desktop

| Home feed | Dark mode |
| :---: | :---: |
| <img src="docs/screenshots/desktop-feed.png" alt="Desktop home feed" /> | <img src="docs/screenshots/desktop-feed-dark.png" alt="Desktop dark mode" /> |

| Messages | Commune Plus |
| :---: | :---: |
| <img src="docs/screenshots/desktop-messages.png" alt="Direct messages" /> | <img src="docs/screenshots/desktop-plus.png" alt="Commune Plus subscription page" /> |

| Landing | Sign in |
| :---: | :---: |
| <img src="docs/screenshots/landing.png" alt="Landing page" /> | <img src="docs/screenshots/login.png" alt="Sign in screen" /> |

### Mobile

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/mobile-feed.png" width="200" alt="Mobile feed" /><br/><sub>Feed</sub></td>
    <td align="center"><img src="docs/screenshots/mobile-feed-dark.png" width="200" alt="Mobile feed, dark" /><br/><sub>Dark</sub></td>
    <td align="center"><img src="docs/screenshots/mobile-news.png" width="200" alt="Mobile news" /><br/><sub>News</sub></td>
    <td align="center"><img src="docs/screenshots/mobile-messages.png" width="200" alt="Mobile messages" /><br/><sub>Messages</sub></td>
    <td align="center"><img src="docs/screenshots/mobile-menu.png" width="200" alt="Mobile menu" /><br/><sub>Menu</sub></td>
  </tr>
</table>

## Features

**Social**
- Posts with photos, likes, comments and reports, and editing your own posts
- Instagram-style post card: author and time on top, a three-dot menu (copy link, edit, report, mute, block, delete), and like, comment, share and bookmark underneath
- Bookmarks with a private **Saved** page
- Share with the native share sheet, or copy the link
- Double-tap a post to like it, instant comments that roll back if sending fails, and a 5-second **Undo** after deleting a post
- Long posts collapse behind a small inline **… more**
- Tap a photo to open it in a full-screen viewer inside the app (close, zoom and keyboard support), with no new tab
- Delete your own comments, with a confirmation step
- Pin one of your posts to the top of your profile from its three-dot menu, and unpin it any time
- Trending posts on Explore
- Follow people, followers and following lists, profiles with avatars and bios, notifications
- Lowercase usernames only, so profile links are always clean (`/u/username`)
- Block people and set your privacy
- Communities (`c/name`) with their own feeds
- Full-text search across people and posts, with highlighted matches and your recent searches
- Communities have a members list, with owners first and blocked or suspended accounts left out

**Real time**
- Direct messages over Socket.IO: instant delivery, typing indicator, "seen" ticks and online status, with optimistic sending
- Falls back to polling when the live connection is down and catches up when it returns
- Web push notifications for messages, likes, comments and followers, even when the app is closed (Android, desktop, and iPhone once installed to the Home Screen)
- Notification sounds with a volume control, quiet while you are already reading the conversation

**Live news**
- Right-rail "What's happening" panel with the 4 latest headlines, and a News page with topics (top, world, technology, business, sport)
- RSS feeds parsed on the server and cached in memory and in MongoDB, so a cold start never waits on the publishers

**Money**
- Paid posts through [Lemon Squeezy](https://www.lemonsqueezy.com), with a platform fee and creator balance
- **Commune Plus**, a recurring subscription: insights, a lower fee, longer posts, more communities and a badge, with a customer portal, failed-payment handling and clear status
- Test and live payments kept apart, so a test card can never unlock Plus on the real site
- Optional Google AdSense slots on Explore

**Accounts and safety**
- Email and password, plus Sign in with Google
- Short-lived access token in memory, rotating httpOnly refresh cookie, login lockout after repeated failures
- Email verification and password reset (Resend)
- Moderation: reports, an admin page, suspensions
- Export your data or delete your account from Settings; fair-use limits are documented in [docs/LIMITS.md](docs/LIMITS.md)
- Rate limiting, helmet, Zod validation on every write, same-origin checks, log redaction

**Experience**
- Responsive layout: three columns on desktop, bottom tab bar and drawer on mobile
- System, light and dark theme, chosen in Settings and applied before the page paints
- Built-in **Help and FAQ** page and a cookie settings link to change your consent later
- Installable PWA with a branded offline page that reloads itself when you are back online
- Pull to refresh, light haptics on touch devices and a keyboard shortcuts dialog
- Text size setting, a back-to-top button on long feeds and a friendly 404 page
- Accessibility: skip-to-content link, reduced-motion support, labelled form errors, visible focus and screen-reader hints
- Instagram-style skeleton loading, endless scroll, and pages prefetched before you tap them
- Image upload that shrinks on the device and uploads straight to Cloudinary
- Lazy-loaded routes, early data fetching and cached sessions for fast first paint

**Operations**
- Error tracking in the admin page (grouped, with email alerts for new errors) and browser error reporting
- Health and readiness endpoints, request ids on every response
- Share previews (Open Graph tags) for links to posts and profiles, and a report-only Content Security Policy ([docs/CSP.md](docs/CSP.md))

## Tech stack

| Layer | Tools |
| --- | --- |
| Web | React 18, Vite, React Router 6, TanStack Query 5, plain CSS design tokens, service worker |
| API | Node.js, Express 4, Mongoose 8, Zod, JWT, bcryptjs, helmet, express-rate-limit, pino, multer |
| Realtime | Node.js, Socket.IO 4, JWT verification, an always-on service (`apps/realtime`) |
| Shared | `packages/shared`: Zod schemas and DTO types used by web, api and realtime |
| Database | MongoDB (Atlas in production) |
| Services | Cloudinary (images), Resend (email), Lemon Squeezy (payments), Google Identity, Web Push (VAPID) |
| Tooling | TypeScript, npm workspaces, tsup, tsx, Vitest, Supertest, Prettier, GitHub Actions, CodeQL, Dependabot |
| Hosting | Vercel (web and API), plus one small always-on host for the realtime service (a Render blueprint is included) |

## Architecture

```
commune/
├── apps/
│   ├── web/          React single-page app (Vite)
│   │   └── src/      pages, components, hooks, lib (api client, realtime, push, sound), store, styles
│   ├── api/          Express API
│   │   └── src/      routes, controllers, services, models, middleware, tests
│   └── realtime/     Socket.IO service (messages, typing, presence, notification events)
├── packages/
│   └── shared/       Zod schemas and types shared by web, api and realtime
├── docs/             architecture, deployment, security, monitoring, realtime, push, Plus, design
├── render.yaml       blueprint for the realtime service
└── docker-compose.yml  local MongoDB
```

```
Browser ──► Vercel (web) ──/api/* rewrite──► Vercel (API, Express) ──► MongoDB Atlas
   │                                                 ├──► Cloudinary     images
   │                                                 ├──► Resend         email
   │                                                 ├──► Lemon Squeezy  payments + webhooks
   │                                                 ├──► Push services  web push (VAPID)
   │                                                 └──► POST /internal/emit
   └──── WebSocket ──► Realtime service (Socket.IO) ◄───────────┘
```

The web app calls `/api/...` on its own domain and Vercel rewrites it to the API project, so the refresh cookie stays first-party. The REST API stays the source of truth: serverless functions cannot hold WebSocket connections, so a small always-on service pushes live events to browsers, and the app keeps working by polling if it is down. More detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/REALTIME.md](docs/REALTIME.md).

## Getting started

Requirements: Node.js 22+, npm 10+, and either Docker or a MongoDB connection string.

```bash
git clone https://github.com/Haseeb-MernStack/commune.git
cd commune

cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
docker compose up -d mongo    # or point MONGODB_URI at your own MongoDB
npm install
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:4000/api

With the optional keys left blank, development still works: emails are printed in the API log, purchases are simulated, images are stored on disk and messages use polling. To run the realtime service locally, see [docs/REALTIME.md](docs/REALTIME.md).

### Become an admin

Register an account, then:

```bash
npm run make-admin -w @commune/api -- you@example.com
```

## Environment variables

Copy `.env.example` to `.env` (never commit it). Required to run:

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string |
| `JWT_ACCESS_SECRET` | 32+ character secret for access tokens |
| `CLIENT_ORIGIN` | Web origin allowed by CORS, no trailing slash |

Optional features:

| Variable | Enables |
| --- | --- |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Image storage in production |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DAILY_LIMIT` | Verification and reset emails, and the most the site may send a day |
| `LEMONSQUEEZY_API_KEY`, `LEMONSQUEEZY_STORE_ID`, `LEMONSQUEEZY_VARIANT_ID`, `LEMONSQUEEZY_WEBHOOK_SECRET` | Paid posts |
| `LEMONSQUEEZY_PLUS_VARIANT_ID`, `PLUS_PRICE_LABEL`, `PLUS_FEE_PERCENT` | Commune Plus |
| `LEMONSQUEEZY_ACCEPT_TEST_MODE` | `true` only while testing payments; leave `false` on the real site |
| `PLATFORM_FEE_PERCENT` | Platform share of paid posts |
| `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID` | Sign in with Google |
| `VITE_ADSENSE_CLIENT`, `VITE_ADSENSE_FEED_SLOT` | AdSense |
| `CONTACT_EMAIL` | Also email contact-form messages |
| `REQUIRE_VERIFIED_EMAIL` | Force verified email before interacting |
| `REALTIME_URL`, `REALTIME_SECRET` (API) and `VITE_REALTIME_URL` (web) | Real-time messages; `REALTIME_SECRET` is shared by the API and the realtime service |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push notifications (generate keys with `npx web-push generate-vapid-keys`) |
| `ALERT_EMAIL` | Where new-error alerts are emailed (falls back to `CONTACT_EMAIL`) |
| `TRUST_PROXY` | Reverse proxy count (2 on Vercel) |

The realtime service has its own small set (`JWT_ACCESS_SECRET`, `REALTIME_SECRET`, `CLIENT_ORIGIN`, `API_URL`), listed in [docs/REALTIME.md](docs/REALTIME.md). `VITE_*` values are baked into the web build, so redeploy the web project after changing them.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API and web with hot reload |
| `npm run typecheck` | TypeScript check for shared, api, web and realtime |
| `npm test` | API and realtime tests |
| `npm run build` | Production build of api, web and realtime |
| `npm run format` | Prettier |
| `npm run lint` | ESLint |
| `npm run e2e` | Playwright end-to-end tests |
| `npm run doctor` | Checks your local setup (Node, `.env`, MongoDB, ports) and says how to fix problems |
| `npm run make-admin -w @commune/api -- you@example.com` | Make an account an admin |
| `npm run migrate -w @commune/api` | Dry run of pending database migrations; add `-- --apply` to apply them ([details](docs/DEPLOYMENT.md)) |
| `npm run counts:check -w @commune/api` | Counts the posts whose like or comment count is wrong; add `-- --fix` to repair them ([details](docs/DATABASE.md#wrong-like-and-comment-counts)) |

## Testing and CI

```bash
npm run typecheck
npm test
```

API tests use Vitest and Supertest with mocked models, so they need no database. The realtime service is tested with real Socket.IO clients. GitHub Actions (Node 22) runs typecheck, tests and the build on every push and pull request, plus end-to-end tests, a security workflow (CodeQL, a dependency audit gate, dependency review on pull requests and secret scanning) and an OpenSSF Scorecard check. All workflow actions are pinned to commit SHAs, and Dependabot keeps them and the npm packages up to date.

## Security

- Short-lived JWT (pinned algorithm) in memory and a rotating httpOnly refresh cookie
- Login lockout after repeated failures, email verification, rate limits on every sensitive route
- Zod validation on every write, a same-origin check on writes, `Cache-Control: no-store` on API responses
- Logs redact secrets and cookies; production builds contain no `console` calls
- Payment webhooks are signature-checked, idempotent and ignore out-of-order events; test-mode payments are refused on a live site
- Push subscriptions only accept real push-service hosts

Read the full policy and the GitHub account checklist in [docs/SECURITY.md](docs/SECURITY.md). To report a vulnerability privately, see [SECURITY.md](SECURITY.md).

## Monitoring

Server and browser errors are grouped by fingerprint and shown in the admin page, with an email for each new kind of error. `GET /api/health` and `GET /api/health/ready` are ready for uptime monitors, and every response carries an `X-Request-Id` to find it in the logs. See [docs/MONITORING.md](docs/MONITORING.md).

## Deployment

Commune runs as **two Vercel projects** from this one repository, plus MongoDB Atlas and one small always-on service for real time.

| Project | Root directory | Notes |
| --- | --- | --- |
| Web | `apps/web` | Rewrites `/api/*` and `/uploads/*` to the API project |
| API | `apps/api` | Build command `npm run build:vercel`, function `api/index.js` |
| Realtime | repository root | Render blueprint in `render.yaml`; any always-on Node host works |

Step-by-step setup, environment variables and a troubleshooting list are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Before taking real payments, follow the go-live checklist in [docs/PLUS.md](docs/PLUS.md).

## API overview

All routes are under `/api`.

| Area | Examples |
| --- | --- |
| Auth | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/google` |
| Posts | `GET /posts`, `POST /posts`, `POST /posts/:id/like`, `POST /posts/:id/comments`, `POST /posts/:id/bookmark`, `GET /posts/saved`, `PUT` and `DELETE /posts/:id/pin` |
| People | `GET /users/:username`, `POST /users/:username/follow`, `GET /users/:username/followers`, `GET /users/:username/following`, `PATCH /users/me/privacy`, `GET /users/me/export` |
| Blocking | `GET /users/me/blocks`, `PUT` and `DELETE /users/:username/block` |
| Communities | `GET /communities`, `POST /communities`, `POST /communities/:slug/join` |
| Messages | `GET /messages`, `POST /messages/with/:username`, `GET /messages/unread-count` |
| Badges | `GET /me/counts` (both unread badge counts in one request) |
| News | `GET /news?topic=technology` |
| Notifications | `GET /notifications`, `POST /push/subscribe`, `PUT /push/preferences`, `POST /push/test` |
| Uploads | `POST /uploads/sign`, `POST /uploads/complete`, `POST /uploads` |
| Payments | `GET /billing`, `POST /billing/portal`, `POST /webhooks/lemonsqueezy` |
| Admin | Reports, user moderation and the error log |
| Operations | `GET /health`, `GET /health/ready`, `POST /client-errors` |

The full reference, with every route's sign-in rules, request and response formats and rate limits, is in [docs/openapi.yaml](docs/openapi.yaml). The routes themselves are in `apps/api/src/routes/index.ts`.

## Roadmap

- [x] Auth, profiles, follows, notifications
- [x] Image uploads, search, moderation
- [x] Email verification and password reset
- [x] Paid posts and Commune Plus
- [x] Communities, live news, direct messages
- [x] PWA, responsive design, dark mode
- [x] Real-time messages and notifications (Socket.IO)
- [x] Web push notifications and notification sounds
- [x] Security hardening, CI security checks, error monitoring
- [x] Skeleton loading, endless scroll and faster news
- [x] Instagram-style post card, bookmarks and the Saved page
- [x] Theme switch, Help page and cookie settings
- [x] Lowercase usernames
- [x] Account data export and deletion, end-to-end tests in CI
- [x] Trending posts on Explore
- [x] In-app photo viewer, pull to refresh and keyboard shortcuts
- [x] Rate limiting that scales per account ([Scaling](docs/SCALING.md))
- [ ] Reshare (repost) a post
- [ ] Block and report inside messages
- [ ] Redis adapter to run several realtime instances
- [ ] Hashtags
- [ ] Internationalisation

## Documentation

| Guide | Topic |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | How the pieces fit together |
| [API reference](docs/openapi.yaml) | Every route, in OpenAPI format |
| [Deployment](docs/DEPLOYMENT.md) | Vercel, MongoDB Atlas and environment variables |
| [Real time](docs/REALTIME.md) | The Socket.IO service and how to deploy it |
| [Push notifications](docs/PUSH.md) | VAPID keys, browsers and iPhone |
| [Commune Plus and payments](docs/PLUS.md) | Lemon Squeezy setup, testing and going live |
| [Security](docs/SECURITY.md) | Policy and account checklist |
| [Monitoring](docs/MONITORING.md) | Error tracking, health checks and alerts |
| [Uploads](docs/UPLOADS.md) | Cloudinary direct uploads |
| [Performance](docs/PERFORMANCE.md) | Loading and caching |
| [Vercel limits and cost](docs/VERCEL.md) | What uses the most quota and how to read the Usage page |
| [Design](docs/DESIGN.md) | Tokens and components |
| [Components](docs/COMPONENTS.md) | Catalogue of the shared web components, their props and where they are used |
| [Limits](docs/LIMITS.md) | Fair-use quotas |
| [Scaling](docs/SCALING.md) | Preparing for traffic spikes |
| [Content Security Policy](docs/CSP.md) | Report-only CSP rollout |
| [Backups](docs/BACKUPS.md) | Database backups |
| [Database](docs/DATABASE.md) | Collections, fields, indexes and retention |
| [Development](docs/DEVELOPMENT.md) | Working on the code |
| [First contribution](docs/FIRST_CONTRIBUTION.md) | Your first pull request, step by step. |
| [Testing](docs/TESTING.md) | How to run unit, component and end-to-end tests, and what CI checks |

## Community

Contributors and users hang out on Discord. Come say hello, ask questions, share ideas and find something to work on.

**[Join the Commune Discord](https://discord.gg/qk2gfMaAf)**

### Follow along

Hey contributors: connect and follow so you never miss a release, a new "good first issue" or a shout-out for your merged pull request.

| | |
|---|---|
| <a href="https://www.instagram.com/commune.open/"><img alt="Instagram" src="https://img.shields.io/badge/Instagram-%40commune.open-E4405F?style=flat-square&logo=instagram&logoColor=white" /></a> | The project: updates, new features and community highlights. |
| <a href="https://www.instagram.com/haseeb.mernstack/"><img alt="Instagram" src="https://img.shields.io/badge/Instagram-%40haseeb.mernstack-C13584?style=flat-square&logo=instagram&logoColor=white" /></a> | The maintainer: MERN stack tips, open-source lessons and how Commune is built. |

## Contributing

Contributions are welcome, and there are plenty of labelled beginner-friendly and frontend issues to pick from. Read [CONTRIBUTING.md](CONTRIBUTING.md), say hi on [Discord](https://discord.gg/qk2gfMaAf), open an issue to discuss larger changes, and make sure `npm run typecheck` and `npm test` pass before opening a pull request. New to open source? Start with the [first-contribution walkthrough](docs/FIRST_CONTRIBUTION.md).

## Contributors

Commune is built in the open, and everyone who gets a pull request merged appears below automatically. The list is generated live from GitHub, so there is nothing to edit by hand: merge a pull request and your avatar shows up.

<a href="https://github.com/Haseeb-MernStack/commune/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Haseeb-MernStack/commune&max=100&columns=12" alt="Commune contributors" />
</a>

Want to see your face here? Pick an issue labelled [`good first issue`](https://github.com/Haseeb-MernStack/commune/labels/good%20first%20issue), follow [First contribution](docs/FIRST_CONTRIBUTION.md), and open a pull request. See the full list and activity on the [contributors graph](https://github.com/Haseeb-MernStack/commune/graphs/contributors).

[![Star history](https://api.star-history.com/svg?repos=Haseeb-MernStack/commune&type=Date)](https://star-history.com/#Haseeb-MernStack/commune&Date)

## License

[MIT](LICENSE)

<div align="center"><sub>Built with the MERN stack. If Commune helps you, consider giving it a ⭐</sub></div>
