# Contributor Security Checklist

A concise checklist for writing secure code in Commune. For full hardening details, see
[docs/SECURITY.md](SECURITY.md).

> **Found a real vulnerability?** Do **not** open a public issue or PR. Report it privately as
> described in [SECURITY.md](../SECURITY.md).

## 1. Validate input

- Define shared Zod schemas in `packages/shared/src/index.ts` so the web app and API stay in sync.
- Use `validate(schema)` for request bodies or `validate(schema, "query")` for query strings
  (`apps/api/src/middleware/validate.ts`). It stores parsed data on `req.body` or
  `res.locals.query` and omits rejected values from error responses.
- Escape user text passed to `RegExp` with `escapeRegex` (`apps/api/src/utils/regex.ts`).
- Middleware order varies by route. On `PATCH /posts/:id`, validation runs before quota and the
  account lookup in `requireActive`:

```ts
// apps/api/src/routes/index.ts
router.patch(
  "/posts/:id",
  requireAuth,
  validate(updatePostSchema),
  userQuota("post_edit", POST_EDIT_QUOTA),
  requireActive,
  asyncHandler(posts.updatePost),
);
```

## 2. Check auth and ownership

- Guard routes with the middleware needed for that endpoint (`requireAuth`, `requireActive`,
  `requireAdmin`, `requirePlus` in `apps/api/src/middleware/auth.ts`).
- Read the acting user from `req.userId` (or `req.account` loaded by `requireActive`) instead
  of trusting client-supplied IDs, roles, or prices.
- Do not read `apps/api/src/services/accountCache.ts` directly from handlers.
- Verify ownership before modifying or deleting a resource, and throw `forbidden(...)` from
  `apps/api/src/utils/errors.ts`:

```ts
// apps/api/src/controllers/postController.ts
const post = await Post.findById(id).select("author content imageUrl imageAlt").lean();
if (!post) throw notFound("Post not found");
if (post.author.toString() !== req.userId) throw forbidden("You can only edit your own posts");
```

- Where elevated access applies (e.g. `deletePost`), check `req.userRole === "admin"` or the
  specific membership (`Membership.exists({ user: req.userId, community: post.community, role: "owner" })`).
- Personal access tokens (`cmn_...`) are read-only and allow-listed in
  `apps/api/src/config/tokenScopes.ts`.

## 3. Never log or commit secrets

- Use `logger` from `apps/api/src/config/logger.ts` instead of `console.log`. Its `redact` list
  masks common secret fields (`headers`, `password`, `passwordHash`, `token`, `accessToken`,
  `refreshToken`, `authorization`, `cookie`, `signature`, `apiKey`, `secret`).
- Request logging in `apps/api/src/app.ts` (`pinoHttp`) logs only `id`, `method`, `url` (without
  query string), and `statusCode`. Do not log headers, cookies, tokens, bodies, or client IPs.
- Never commit `.env` files, keys, tokens, or personal data. CI runs Gitleaks across git history
  (`.gitleaks.toml`).

## 4. Credentials and environment variables

- Validate new API environment variables with Zod in `apps/api/src/config/env.ts`.
- Document new keys in `.env.example` with blank or placeholder values.
- Never prefix server-only secrets with `VITE_` (those values are bundled for the browser).

## 5. Reuse ID and date helpers

- **Route IDs:** `idParam(req, "id")` (`apps/api/src/utils/params.ts`) validates MongoDB
  `ObjectId` params and throws `400` on invalid values.
- **Request IDs:** `resolveRequestId` / `validRequestId` (`apps/api/src/utils/requestId.ts`).
- **Dates/times (web):** `formatDate` / `formatDateTime` (`apps/web/src/lib/format.ts`),
  `timeAgo` (`apps/web/src/lib/time.ts`), and `useNow` (`apps/web/src/lib/clock.ts`).

```ts
// API controller (e.g. apps/api/src/controllers/reportController.ts)
const id = idParam(req, "id");

// Web app
const joined = formatDate(user.createdAt, "medium");
const age = timeAgo(post.createdAt, now);
```

## See also

- [SECURITY.md](../SECURITY.md) — private vulnerability reporting policy.
- [docs/SECURITY.md](SECURITY.md) — hardening architecture, CSRF layers, and request limits.
- [CONTRIBUTING.md](../CONTRIBUTING.md) — contribution workflow and conventions.
