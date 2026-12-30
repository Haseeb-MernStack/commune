import type { AuthResponse } from "@commune/shared";

// Production builds always call the same origin ("/api"), which Vercel forwards to the API
// (see apps/web/vercel.json). That keeps the login cookie first-party. VITE_API_URL is only
// used in development, so a stray value in the hosting dashboard can't break a deployed site.
const BASE = import.meta.env.PROD
  ? "/api"
  : (import.meta.env.VITE_API_URL ?? "http://localhost:4000/api");
// Uploaded files are served from the API origin, e.g. http://localhost:4000/uploads/abc.png.
// With a relative VITE_API_URL such as "/api" this is "", so "/uploads/..." stays relative.
const ORIGIN = BASE.replace(/\/api\/?$/, "");

let accessToken: string | null = null;
/** When the access token expires, by this browser's clock (null = unknown). */
let accessTokenExpiresAt: number | null = null;
let refreshing: Promise<AuthResponse | null> | null = null;

/** Renew the session this long before the access token expires, so no request gets a 401. */
const REFRESH_MARGIN_MS = 30_000;

/**
 * How long an access token stays valid, in milliseconds, read from its `iat` and `exp` claims.
 * The signature is not checked: the server does that. Null when the token cannot be read.
 */
export function tokenLifetimeMs(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const { iat, exp } = JSON.parse(json) as { iat?: unknown; exp?: unknown };
    if (typeof iat !== "number" || typeof exp !== "number" || exp <= iat) return null;
    return (exp - iat) * 1000;
  } catch {
    return null;
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null) {
  accessToken = token;
  // Counted from now with the token's own lifetime, not from `exp`, so a device clock that is
  // off does not make every request refresh first (or never).
  const lifetime = token ? tokenLifetimeMs(token) : null;
  accessTokenExpiresAt = lifetime === null ? null : Date.now() + lifetime;
}

/** True when the access token expires within the margin, so it is renewed before a request. */
function accessTokenExpiresSoon(): boolean {
  return accessTokenExpiresAt !== null && Date.now() >= accessTokenExpiresAt - REFRESH_MARGIN_MS;
}

// ---- Session hint: lets the app skip, or start earlier, the "am I logged in?" round trip ----
// "1" = this browser has a session, "0" = known guest, missing = unknown (ask the server once).
// The hint is never trusted for access; the server still checks every request.
const HINT_KEY = "commune_session";
export type SessionHint = "1" | "0" | null;

export function readSessionHint(): SessionHint {
  try {
    const v = localStorage.getItem(HINT_KEY);
    return v === "1" || v === "0" ? v : null;
  } catch {
    return null;
  }
}

export function writeSessionHint(hint: "1" | "0") {
  try {
    localStorage.setItem(HINT_KEY, hint);
  } catch {
    /* private mode or blocked storage: the app just works without the shortcut */
  }
}

// index.html starts a few requests before this script has even downloaded (news, public
// posts, session refresh). Take the response over once instead of asking the server again.
type EarlyMap = Record<string, Promise<Response> | undefined>;
function takeEarly(path: string): Promise<Response> | undefined {
  const map = (window as unknown as { __early?: EarlyMap }).__early;
  const hit = map?.[path];
  if (map) delete map[path];
  return hit;
}

/**
 * True only when the server itself said the session is over (the refresh answered 401 or 403).
 * A network failure or a server error leaves it false: the session may still be valid, so those
 * must never sign anyone out.
 */
let lastRefreshEndedSession = false;

async function refreshSession(): Promise<AuthResponse | null> {
  refreshing ??= (
    takeEarly("/auth/refresh") ??
    fetch(`${BASE}/auth/refresh`, { method: "POST", credentials: "include" })
  )
    .then(async (res) => {
      lastRefreshEndedSession = res.status === 401 || res.status === 403;
      if (!res.ok) return null;
      const data = (await res.json()) as AuthResponse;
      setAccessToken(data.accessToken);
      return data;
    })
    .catch(() => {
      lastRefreshEndedSession = false;
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function refresh(): Promise<boolean> {
  return (await refreshSession()) !== null;
}

/** Called when a signed-in request finds the session over and it cannot be renewed. */
const sessionExpiredListeners = new Set<() => void>();
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

// Starts at page load (not after React renders) unless this browser is a known guest.
let boot: Promise<AuthResponse | null> | null = readSessionHint() === "0" ? null : refreshSession();
void boot?.finally(() => {
  boot = null;
});
const bootPromise = boot;
/** Resolves with the restored session (or null). Used once by the AuthProvider. */
export const bootSession = (): Promise<AuthResponse | null> => bootPromise ?? Promise.resolve(null);

/** Turns a stored upload path like "/uploads/x.png" into a URL the browser can load. */
export function assetUrl(path: string | null | undefined): string | undefined {
  return path ? `${ORIGIN}${path}` : undefined;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    keepalive?: boolean;
    signal?: AbortSignal;
    /**
     * Send no `Authorization` header. For public reads that are the same for everyone: Vercel's CDN
     * never answers a request that carries one, so with it each call would run the API function.
     */
    anonymous?: boolean;
  } = {},
  retry = true,
): Promise<T> {
  const isForm = options.body instanceof FormData;
  // Requests that need a login wait for the session restore that is already in flight, instead
  // of going out without a token, failing with 401 and being repeated.
  if (boot && !accessToken && !options.anonymous && !path.startsWith("/auth/")) await boot;
  // A token that is about to expire is renewed first, instead of sending a request that comes
  // back 401 and has to be repeated. Parallel requests share the same refresh. If it fails, the
  // request still goes out and the 401 path below decides what happens. A `keepalive` request
  // (sent while the page closes) must go out at once: the page may be gone after a refresh.
  if (
    accessToken &&
    accessTokenExpiresSoon() &&
    !options.anonymous &&
    !options.keepalive &&
    !path.startsWith("/auth/")
  ) {
    await refreshSession();
  }

  const send = () =>
    fetch(`${BASE}${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      // Lets a request finish even if the page is closing (used for a pending delete).
      keepalive: options.keepalive,
      // Lets React Query (or any caller) cancel a read that is no longer needed. Never pass it for
      // a write: a started write must finish.
      signal: options.signal,
      headers: {
        // For FormData the browser sets the multipart Content-Type (with boundary) itself.
        ...(options.body && !isForm ? { "Content-Type": "application/json" } : {}),
        ...(accessToken && !options.anonymous ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: options.body
        ? isForm
          ? (options.body as FormData)
          : JSON.stringify(options.body)
        : undefined,
    });

  // A plain GET may already have been started by index.html; use that response if it worked.
  const early = !options.method && !options.body && retry ? takeEarly(path) : undefined;
  const earlyRes = early ? await early.catch(() => undefined) : undefined;
  const res = earlyRes?.ok ? earlyRes : await send();

  if (res.status === 401 && retry && !options.anonymous && !path.startsWith("/auth/")) {
    const wasSignedIn = accessToken !== null;
    if (await refresh()) return api<T>(path, options, false);
    // The session ended elsewhere (expired, revoked, signed out in another browser): sign out here
    // too, so this tab does not keep showing the account's data. Only when the server said so: an
    // unreachable server (offline, a deploy) is not a reason to drop a session that may be valid.
    if (wasSignedIn && lastRefreshEndedSession) {
      setAccessToken(null);
      sessionExpiredListeners.forEach((l) => l());
    }
  }

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    // Hosting platforms answer some failures (too large, overloaded) with a plain page, not our JSON.
    const fallback =
      res.status === 413
        ? "That file is too large."
        : res.status === 429
          ? "Too many requests, wait a moment and try again."
          : res.status >= 500
            ? "The server had a problem. Try again in a moment."
            : "Something went wrong";
    throw new ApiError(res.status, data.error ?? fallback);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Builds "/path?a=1&b=2", skipping undefined or empty values. */
export function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

export { refresh as tryRefresh };
export { BASE as API_BASE };
