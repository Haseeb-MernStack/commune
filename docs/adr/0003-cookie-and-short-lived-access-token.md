# 0003. Cookie and short-lived access token

## Status

Accepted

## Context

The web app needs to call the API as a signed-in user without storing a
long-lived credential where page JavaScript can read it.

## Decision

- `POST /api/auth/register` or `/login` returns the access token and sets an
  httpOnly `commune_rt` cookie scoped to `/api/auth`.
- The web app keeps the access token in memory only and sends it as a Bearer
  token.
- On a 401, the client calls `POST /api/auth/refresh`.
- The refresh token is rotated on every use: the old one is deleted and a new
  one is issued.
- Refresh tokens are random strings; only their SHA-256 hash is stored, with
  a TTL index.
- Access tokens live 15 minutes.
- `NODE_ENV=production` makes the cookie `Secure`.
- The realtime handshake uses the same HS256 secret.

## Consequences

- A stolen access token is usable for at most 15 minutes.
- Suspending a user ends every session (all refresh tokens are deleted), but
  they can still read for up to 15 minutes.
- Write routes run `requireActive` (a database lookup), so suspension blocks
  writes immediately even with a valid token.

## Alternatives considered

- Access token in localStorage.
- Long-lived tokens.
- Server-side sessions for every request.

## Links

- [Architecture](../ARCHITECTURE.md)
