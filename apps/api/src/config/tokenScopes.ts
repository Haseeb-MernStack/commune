import type { TokenScope } from "@commune/shared";

/**
 * The only routes a personal access token may call, and the scope each one needs. This is an
 * allow-list: a route that is not here cannot be reached with a token, however it is guarded
 * otherwise. Account, billing, messages, notifications, admin and token management are therefore
 * out of reach by default, and so is every route that writes.
 *
 * Keys are `METHOD /api/path` exactly as declared in routes/index.ts. Only GET routes may be
 * listed (tokenScopes.test.ts enforces that, and that every entry is a real route).
 */
export const TOKEN_ROUTES: Readonly<Record<string, TokenScope>> = {
  "GET /api/users/me": "read:profile",
  "GET /api/users/:username": "read:profile",
  "GET /api/users/:username/posts": "read:posts",
  "GET /api/posts": "read:posts",
  "GET /api/posts/:id": "read:posts",
};

/** What this request needs, or null when tokens may not call it at all. */
export function scopeForRoute(method: string, routePath: string): TokenScope | null {
  return TOKEN_ROUTES[`${method.toUpperCase()} ${routePath}`] ?? null;
}
