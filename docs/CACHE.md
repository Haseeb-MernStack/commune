# Shared cache (optional Redis)

Commune runs the API as serverless functions. Each instance has its own memory, which is empty after a cold start and not shared with other instances. The cache service (`apps/api/src/services/cache.ts`) lets several features share data between instances when a Redis database is available, and keeps working without one.

## Turning it on

1. Create a Redis database that has an HTTPS (REST) endpoint. [Upstash](https://upstash.com) has a free tier.
2. Set two environment variables on the API (see `.env.example`):
   - `REDIS_REST_URL`: the REST address (must start with `https://`)
   - `REDIS_REST_TOKEN`: the REST token
3. Redeploy. Nothing else changes.

Without both variables each instance keeps a small memory cache, exactly as before.

## How it behaves

- Keys are prefixed with `commune:v1:`. Change the version in `KEY_PREFIX` to start from an empty cache.
- Every Redis call has an 800 ms timeout. On a timeout or an error the request continues with the memory copy or loads from the database. A cache problem never fails a request.
- The URL and token are never logged.
- Values are stored as JSON with an expiry.

## Using it

```ts
import { cache } from "../services/cache.js";

const items = await cache.remember("news:world", 600, () => loadNews());
```

Available: `get`, `set`, `del`, `incr` (a counter that expires) and `remember`.

## What uses it

- **News**: the shared copy of the headlines for each topic. With Redis it lives there (kept for six hours, the longest an older copy may be served when every feed is down); without Redis it stays in the `newscaches` MongoDB collection as before.
- **Suspended authors (`banned:authors`) & public feeds**: `bannedAuthorIds()` caches the suspended account IDs in Redis for 30 seconds under a shared generation (`banned:authors:gen`, reading directly from MongoDB when Redis is off). `banUser`, `unbanUser`, and `deleteAccount` bump `banned:authors:gen` before advancing the public feed generation (`public:posts:gen`) and deleting local keys so server-side feeds drop suspended authors immediately; public HTTP responses also allow short-lived CDN/browser caching and suggestions expire after 60 seconds.
