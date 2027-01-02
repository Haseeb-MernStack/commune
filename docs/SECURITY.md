# Security

How Commune protects its users and what you must configure yourself. To report a vulnerability,
see [SECURITY.md](../SECURITY.md).

## Usage limits

Emails, uploads and checkouts are limited per address, per account and for the whole site; see
[Usage limits](LIMITS.md).

## Built in

| Area | What is done |
| --- | --- |
| Passwords | scrypt from `node:crypto` (N=2^16, r=8, p=2), run on the thread pool so hashing never blocks the event loop; login answers are identical for unknown email, wrong password and locked account; dummy hash keeps timing similar. Older bcrypt hashes still work and are replaced at the next sign-in. See "Password hashing" below |
| Brute force | IP rate limits on auth and email routes, plus a database-backed lock: 8 wrong passwords lock the account for 15 minutes (works across serverless instances) |
| Sessions | 15-minute access token (HS256 pinned, kept in memory only); refresh token is an opaque random value, stored hashed, rotated on every use (a replayed one ends its whole session family), httpOnly + Secure + SameSite=Lax cookie scoped to `/api/auth` |
| CSRF | SameSite cookies, Bearer tokens for writes, and two checks on every write: Fetch Metadata (`Sec-Fetch-Site: cross-site` is refused in all environments) and an Origin check that refuses cross-origin writes in production. See [Layers against cross-site requests](#layers-against-cross-site-requests) |
| Input | Zod validation on every body and query; objects such as `{"$ne": ""}` are rejected, so NoSQL operator injection is not possible through validated routes; 32 KB JSON limit (see [Request size limits](#request-size-limits)) |
| Output | React escapes all text; no raw HTML is rendered; uploaded image URLs must match a strict pattern; external links use `rel="noopener noreferrer"` |
| Uploads | Random file names, server-checked image type, size limits, signed direct upload tickets, deletion only when unreferenced |
| Payments | Webhook signature verified over the raw body, events older than 30 days refused, each event applied once; amounts and ownership come from the database, not the client |
| Responses | `Cache-Control: no-store` on API answers, Helmet headers, no `X-Powered-By`, generic 500 errors (details only in server logs) |
| Logging | Request logs contain only method, path (no query string) and status. Headers, cookies, tokens and client IPs are never written; a redaction list covers hand-written logs |
| Browser console | Production builds strip every `console.*` call and `debugger` statement; source maps are off |
| Privacy | Emails are never returned to other users; only the public profile is cached in the browser |
| CI | CodeQL, `npm audit`, dependency review on pull requests, secret scanning of the full git history, weekly Dependabot updates, least-privilege workflow tokens |

## You must do these (cannot be done from code)

1. **Turn on 2FA** on GitHub, Vercel, MongoDB Atlas, Cloudinary, Resend and Lemon Squeezy.
2. **GitHub → Settings → Branches**: protect `main`: require a pull request, require the `CI` and
   `Security` checks to pass, block force pushes.
3. **GitHub → Settings → Code security**: enable *Private vulnerability reporting*, *Dependabot
   alerts* and *Secret scanning with push protection*.
4. **Vercel**: mark every secret environment variable as **Sensitive**. Use different secrets for
   Preview and Production, or leave secrets out of Preview.
5. **MongoDB Atlas**: use a strong database password, a user limited to this one database with
   `readWrite`, and enable backups. Allowing `0.0.0.0/0` is required on Vercel, so the password
   and TLS are your protection.
6. **Rotate secrets** if they were ever pasted into a chat, issue or log: `JWT_ACCESS_SECRET`
   (this signs everyone out), Cloudinary, Resend, Lemon Squeezy keys.
7. **Never commit `.env`**. Run `git status` before every commit.
8. **Least-privilege keys**: give Resend a sending-only key and Cloudinary a key that can only upload.

## Web security headers (Vercel)

Add the `headers` block from the pull request description to `apps/web/vercel.json`. The
`Content-Security-Policy-Report-Only` header only reports problems in the browser console. After
a week of clean browsing (sign-in with Google, ads, uploads, payments), rename it to
`Content-Security-Policy` to enforce it. Violations are collected on the Admin page; see [CSP.md](CSP.md) for how to read them and what to check first.

## Known limits

- Rate limit counters held in memory are per serverless instance, so they are best-effort. The
  login lock is stored in MongoDB and is exact.
- A login lock can be triggered by someone else for 15 minutes. This is the usual trade-off; the
  owner can still use "Forgot password", which also unlocks the account.
- Messages are protected in transit and at rest by the platform, but are not end-to-end encrypted.

## Layers against cross-site requests

A write (any method other than GET, HEAD or OPTIONS) goes through `originGuard` in `apps/api/src/middleware/security.ts` before it reaches a route:

1. **Fetch Metadata** (every environment). Browsers set `Sec-Fetch-Site` themselves and page scripts cannot change it.
   - `cross-site`: refused with 403, except for the paths in `CROSS_SITE_WRITE_PATHS` (today only `/csp-report`, which browsers send themselves and which carries no cookies).
   - `none`: refused for writes, because it means the person opened the address in the browser itself (a navigation).
   - `same-origin` and `same-site`: allowed.
   - Missing or unknown (curl, server to server calls, older browsers): this layer has no opinion and the next one decides.
2. **Origin** (production only). A write that carries an `Origin` other than `CLIENT_ORIGIN` is refused. A write with no `Origin` is left to the token checks.

The payment webhook is mounted outside this guard. It is called by the provider's servers, so it has no browser headers, and it is protected by its signature over the raw body.

The web app calls the API through the same-origin `/api` rewrite, so its requests arrive as `same-origin`. If you ever point the web app straight at an API on another site, those writes would be refused by layer 1 and the API address would need to be added to the plan first.

## Request size limits

A request past one of these limits is refused with a 4xx before it reaches a route. The values are in `apps/api/src/config/requestLimits.ts` and the checks in `apps/api/src/middleware/requestLimits.ts`.

| What | Limit | Answer |
| --- | --- | --- |
| Path and query string | 2,000 characters | 414 `URI_TOO_LONG` |
| All request headers together | 16 KB | 431 `HEADERS_TOO_LARGE` |
| Query parameters, a repeated name counted each time | 20 | 400 `BAD_REQUEST` |
| Nested or list parameters (`a[b]=1`, `a[]=1`) | not accepted | 400 `BAD_REQUEST` |
| JSON body | 32 KB | 413 `PAYLOAD_TOO_LARGE` |
| Keys and list items in a JSON body, at every level | 100 | 400 `BAD_REQUEST` |
| Requests on one keep-alive connection | 1,000 | the connection is closed and the client opens a new one |

- On the long-lived server (`server.ts`), Node counts the address and the headers together. It answers 431 itself, without a JSON body, when they pass the two limits added up (18,384 bytes), so a very long address gets that 431 and not a 414. The limit per connection exists only there. On Vercel the platform owns the server, so the check in the app applies, and only to requests that the platform lets through.
- The payment webhook and `/api/csp-report` read their own bodies (200 KB and 10 KB), so the limit on fields does not apply to them.
- A route that needs more than this should raise the value there on purpose, with a test.

## Security activity

Every account has a list of what happened to it in the last 90 days, shown only to its owner in
Settings: sign-ins, account creation, password resets and changes, email verification and lockouts after
too many wrong passwords. It addresses one threat: someone who gets into an account (a reused
password, a stolen session) can act for a long time because the owner never sees it.

- Events are written by `recordSecurityEvent` (`services/securityEvents.ts`), one line per call
  site. It never throws, so a failed write cannot block a sign-in.
- Only a /24 (IPv4) or /48 (IPv6) network and "Browser on System" are stored, never a full
  address, a raw user agent, a token, a password or a session id.
- `GET /api/users/me/security-events` takes the owner from the session. The request cannot name
  another account.
- Rows expire after 90 days, are part of the data export and are deleted with the account.
- Not recorded yet, because the features do not exist: email change, signing out other sessions
  without changing the password (#353).

## Changing the password

`POST /api/me/password` lets a signed-in person change the password in Settings. It addresses two
threats: someone who knows the old password or holds a session keeps their access until the owner
acts, and someone at an unlocked browser could try to take the account over.

- The current password is asked for. A wrong one counts towards the same lock as sign-in (8 wrong
  passwords, 15 minutes), so the route gives no extra guesses. A locked account and a wrong
  password get the same answer.
- Every refresh token and every open reset link of the account is deleted, and the browser that made
  the change gets a new session. The account's `sessionVersion` goes up in the same write as the
  password (also on a reset), and a refresh token made under an older number is refused, so a sign-in
  or refresh that was under way during the change leaves no lasting session. Access tokens that were already handed out are not looked up in the
  database, so they work until they expire: 15 minutes at most.
- The owner gets a `password_changed` line in the security activity and an email without any link. The
  email is not counted per visitor, so whoever makes the change cannot use up that limit first to
  keep it from going out.
- Accounts made with Google have a random password nobody knows. "Forgot your password?" sets one.

## Refresh token reuse

Every refresh token belongs to a family: all tokens that descend from one sign-in. Refreshing
marks the presented token as used and issues a new one in the same family. A used token is kept
for 24 hours (it is trimmed to that by the TTL index, so storage stays bounded) so a replay can be
recognised.

- A used token presented again within 10 seconds is treated as a race, for example two tabs
  refreshing together. It gets its own new token in the family and nothing is revoked.
- A used token presented later means two parties hold it. Every token of the family is deleted,
  a `refresh_reuse` event is added to the owner's security activity and the answer is 401, so the
  person signs in again. Other sign-ins (other devices) are not affected.
- The limit: a token replayed more than 24 hours after use is simply unknown, so it is refused
  without revoking the family. Tokens issued before families existed use their own id as family.

## Password hashing

All hashing and checking lives in `apps/api/src/utils/password.ts` (`hashPassword`, `verifyPassword`, `needsRehash`).

- **Algorithm.** scrypt (`node:crypto`), 16 byte random salt, stored as `$scrypt$ln=16,r=8,p=2$<salt>$<hash>`. Node runs scrypt on the libuv thread pool, so a burst of sign-ins does not stall other requests, and it needs no native package, so it installs the same on Vercel, Render and a laptop. On a laptop one hash takes about 230 ms, the same order as the bcrypt cost 12 it replaces.
- **Old hashes.** bcrypt hashes (`$2a$`, `$2b$`, `$2y$`) still verify. After a correct password the stored hash is replaced by a scrypt hash, only if it is still the hash that was just checked, so a password changed in the meantime is not overwritten. Nobody has to reset a password.
- **Raising the cost.** Change `SCRYPT_COST` (never lower it to go faster). Old scrypt hashes keep verifying with the cost written in them and are upgraded at the next sign-in. Each hash running at once needs about `128 * N * r` bytes (64 MiB now), so check the instance memory first.
- **Never logged.** Passwords and hashes are not logged anywhere.

## Personal access tokens

A signed-in person can create up to five read-only tokens in Settings, for scripts and tools (`Authorization: Bearer cmn_...`).

- **Storage.** The secret is `cmn_` plus 32 random bytes. Only its SHA-256 hash and its first few characters (for the list) are stored, so a copy of the database cannot call the API. The secret is shown once, in the answer to creating it, and that answer is sent with `Cache-Control: no-store`.
- **Always ends.** Every token has an expiry (7, 30, 90 or 365 days). A revoked, expired or unknown token is the same 401, immediately, because every request looks the token up. Expired rows are removed a week later.
- **Allow-list, not block-list.** A token can only call the routes listed in `apps/api/src/config/tokenScopes.ts`, each with the scope it needs. A new route is out of reach of tokens until someone adds it there on purpose. Only GET routes may be listed, and account, billing, messages, notifications, admin and token management are checked by `routeGuards.test.ts`. There are no write scopes.
- **Accounts.** A suspended account's tokens stop working at once; deleting the account deletes its tokens.
- **Limits and trail.** 120 requests a minute per token. Creating and revoking a token, and the first use in each hour, add a line to the security activity list, and creating one sends the owner an email.
- **Not a session.** A token cannot create or list tokens, and `lastUsedAt` is written at most once an hour.

## Account lookups and suspension timing

`requireActive` (and `requirePlus`) load the signed-in account once per request and keep it on `req.account`; handlers read that instead of querying the same fields again. It also has the username, for the text of push notifications. Between requests, each server instance remembers the result for 10 seconds (`apps/api/src/services/accountCache.ts`, at most 2,000 accounts, oldest dropped first).

- **Suspension**: the instance that bans or unbans an account forgets it immediately. Other instances can act on an old copy for at most 10 seconds, so a suspended account is refused on every write within 10 seconds of the ban. Sign-in sessions are removed straight away either way.
- **Also cleared at once** on the instance that makes the change: email verification, password reset, Google sign-in verification, subscription changes and account deletion. A role change made with `npm run make-admin` runs in another process and applies within the 10 seconds.
- **Not a decision point for handlers**: authorization decisions stay in the middleware. Handlers must not read the cache directly, and anything a handler changes about its own account (for example, the bio) is not part of the cached fields. The username is, because only deleting the account changes it: for at most 10 seconds after that, another instance can still put the old username in the text and link of a push notification.
- The cache is off in tests unless a test turns it on.
