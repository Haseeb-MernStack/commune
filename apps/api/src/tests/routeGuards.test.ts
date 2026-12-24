import type { Express, RequestHandler } from "express";
import { Router } from "express";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { requireActive, requireAdmin, requireAuth } from "../middleware/auth.js";
import { TOKEN_ROUTES } from "../config/tokenScopes.js";
import { router } from "../routes/index.js";

/**
 * Makes "needs sign-in" the default for every API route (#423). A route must either run
 * requireAuth or be listed in PUBLIC_ROUTES below, so a forgotten requireAuth fails here instead
 * of shipping an open endpoint. Every /admin route must also run requireActive and requireAdmin,
 * in that order (requireAdmin reads the role that requireActive loads).
 *
 * This checks that the guards are wired up, not that they work: that is covered by the
 * behaviour tests (security.test.ts, moderation.test.ts and so on).
 */

/**
 * Routes that are open on purpose, written `METHOD /api/path` exactly as declared. Adding to this
 * list is a security decision: say why the route cannot require a sign-in.
 */
const PUBLIC_ROUTES: Record<string, string> = {
  // Health checks for uptime monitors; reveal nothing but up/down.
  "GET /api/health": "liveness probe",
  "GET /api/health/ready": "readiness probe (checks the database)",

  // Realtime service only. Checks a shared secret in the controller and answers 404 otherwise.
  "GET /api/internal/conversations/:id/participants":
    "shared-secret route for the realtime service",

  // Browser reports; they can happen before sign-in. Rate limited and size capped.
  "POST /api/client-errors": "browser error reports, can happen before sign-in",
  "POST /api/vitals/slow-interactions":
    "sampled browser reports of a slow click, no personal data, rate limited",
  "POST /api/csp-report": "Content-Security-Policy violation reports sent by the browser itself",

  // Auth: these are how a person gets (or recovers) a session, so they cannot need one.
  "POST /api/auth/register": "creates an account",
  "POST /api/auth/login": "signs in with a password",
  "POST /api/auth/google": "signs in with Google",
  "POST /api/auth/refresh": "swaps the refresh cookie for a new access token",
  "POST /api/auth/logout": "clears the refresh cookie; must work with an expired access token",
  "POST /api/auth/forgot-password": "request a reset email; the user is signed out",
  "POST /api/auth/reset-password": "proves ownership with the emailed token",
  "POST /api/auth/verify-email": "proves ownership with the emailed token",

  // Public read-only content for the Explore page and search engines (free posts only).
  "GET /api/public/posts": "guest Explore feed",
  "GET /api/public/posts/trending": "guest trending feed",
  "GET /api/news": "news feed that guests see too",

  // Link previews: chat apps and social crawlers fetch these without credentials.
  "GET /api/share/post/:id": "link preview for a post",
  "GET /api/share/user/:username": "link preview for a profile",

  // Contact form; visitors who are not signed in must be able to write to us. Rate limited.
  "POST /api/contact": "contact form",

  // Called by the payment provider, which cannot sign in. The controller verifies the signature.
  "POST /api/webhooks/lemonsqueezy": "payment webhook, authenticated by its signature",
};

interface RouteLayer {
  handle: RequestHandler;
  name?: string;
}
interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean>; stack: RouteLayer[] };
  handle?: unknown;
  name?: string;
}
interface RouteInfo {
  key: string;
  path: string;
  handlers: RequestHandler[];
}

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/**
 * Every route in a stack as `METHOD /path` plus its handlers in order. Fails on anything this
 * guard cannot reason about (a nested router, or router-level `use`), so such code cannot slip
 * past the check unnoticed.
 */
function collectRoutes(stack: Layer[], prefix: string, onlyUnder = ""): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const layer of stack) {
    if (!layer.route) {
      throw new Error(
        `routes/index.ts contains a "${layer.name}" layer that is not a plain route (router.use or a ` +
          `nested router). routeGuards.test.ts cannot tell what it protects. Declare routes ` +
          `directly on the router, or teach this test about the new pattern.`,
      );
    }
    const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
    for (const p of paths) {
      const path = prefix + p;
      if (onlyUnder && !path.startsWith(onlyUnder)) continue;
      for (const method of METHODS) {
        if (!layer.route.methods[method]) continue;
        out.push({
          key: `${method.toUpperCase()} ${path}`,
          path,
          handlers: layer.route.stack.map((l) => l.handle),
        });
      }
    }
  }
  return out;
}

/** Routes in routes/index.ts plus the few registered on the app itself under /api. */
function apiRoutes(): RouteInfo[] {
  const app = createApp() as Express & { _router: { stack: Layer[] } };
  const appLevel = app._router.stack.filter((l: Layer) => l.route);
  return [
    ...collectRoutes(router.stack as unknown as Layer[], "/api"),
    ...collectRoutes(appLevel, "", "/api/"),
  ];
}

/** Human-readable problems with `routes`, one string per problem. Empty means all is well. */
function findProblems(routes: RouteInfo[], publicRoutes: Record<string, string>): string[] {
  const problems: string[] = [];
  const keys = new Set(routes.map((r) => r.key));

  for (const r of routes) {
    const authAt = r.handlers.indexOf(requireAuth);
    const isPublic = r.key in publicRoutes;

    if (isPublic && authAt !== -1) {
      problems.push(
        `${r.key} is on the public list but also requires sign-in. Remove it from PUBLIC_ROUTES.`,
      );
    }
    if (authAt === -1 && !isPublic) {
      problems.push(
        `${r.key} is not protected: it has no requireAuth and is not in PUBLIC_ROUTES. Add ` +
          `requireAuth to the route, or, if it is meant to be open, add it to PUBLIC_ROUTES in ` +
          `apps/api/src/tests/routeGuards.test.ts with a comment saying why.`,
      );
    }

    if (r.path.startsWith("/api/admin/")) {
      const activeAt = r.handlers.indexOf(requireActive);
      const adminAt = r.handlers.indexOf(requireAdmin);
      if (authAt === -1 || activeAt === -1 || adminAt === -1) {
        problems.push(
          `${r.key} is an admin route but is missing ` +
            [
              authAt === -1 ? "requireAuth" : "",
              activeAt === -1 ? "requireActive" : "",
              adminAt === -1 ? "requireAdmin" : "",
            ]
              .filter(Boolean)
              .join(", ") +
            `. Use the adminOnly middleware list.`,
        );
      } else if (!(authAt < activeAt && activeAt < adminAt)) {
        problems.push(
          `${r.key} runs its admin guards in the wrong order. It must be requireAuth, then ` +
            `requireActive, then requireAdmin (requireAdmin reads the role requireActive loads).`,
        );
      }
    }
  }

  for (const entry of Object.keys(publicRoutes)) {
    if (!keys.has(entry)) {
      problems.push(
        `PUBLIC_ROUTES lists "${entry}" but no such route exists. Remove or fix the entry.`,
      );
    }
  }
  return problems;
}

describe("every API route is authenticated or explicitly public (#423)", () => {
  const routes = apiRoutes();

  it("reads the routes", () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(routes.some((r) => r.key === "POST /api/webhooks/lemonsqueezy")).toBe(true);
    expect(routes.some((r) => r.path.startsWith("/api/admin/"))).toBe(true);
    expect(
      routes.some((r) => r.key === "GET /api/me/counts" && r.handlers.includes(requireAuth)),
    ).toBe(true);
  });

  it("has no unprotected route, no stale allow-list entry and guarded admin routes", () => {
    const problems = findProblems(routes, PUBLIC_ROUTES);
    expect(problems, `\n${problems.join("\n")}\n`).toEqual([]);
  });

  it("gives every allow-list entry a reason", () => {
    const blank = Object.entries(PUBLIC_ROUTES).filter(([, why]) => !why.trim());
    expect(blank).toEqual([]);
  });

  describe("would catch mistakes", () => {
    const ok: RequestHandler = (_req, _res, next) => next();
    // Routes written out as data, so the checks run without mounting any handler on a router.
    const route = (method: string, path: string, ...handlers: RequestHandler[]): RouteInfo => ({
      key: `${method} ${path}`,
      path,
      handlers,
    });

    it("flags a new route with no requireAuth", () => {
      const fake = [route("GET", "/api/forgotten", ok)];
      expect(findProblems(fake, {})).toEqual([expect.stringContaining("GET /api/forgotten")]);
      expect(findProblems(fake, {})[0]).toContain("not protected");
    });

    it("accepts a route that requires sign-in, or is on the list", () => {
      const fake = [route("GET", "/api/mine", requireAuth, ok), route("GET", "/api/open", ok)];
      expect(findProblems(fake, { "GET /api/open": "test" })).toEqual([]);
    });

    it("flags an admin route without the admin guard, or with the guards out of order", () => {
      const missing = [route("POST", "/api/admin/x", requireAuth, requireActive, ok)];
      expect(findProblems(missing, {})[0]).toContain("missing requireAdmin");
      const reordered = [
        route("POST", "/api/admin/x", requireAuth, requireAdmin, requireActive, ok),
      ];
      expect(findProblems(reordered, {})[0]).toContain("wrong order");
      const fine = [route("POST", "/api/admin/x", requireAuth, requireActive, requireAdmin, ok)];
      expect(findProblems(fine, {})).toEqual([]);
    });

    it("flags stale or contradictory allow-list entries", () => {
      const fake = [route("GET", "/api/mine", requireAuth, ok)];
      const problems = findProblems(fake, {
        "GET /api/mine": "wrongly listed",
        "GET /api/gone": "no longer exists",
      });
      expect(problems).toHaveLength(2);
    });

    it("refuses a nested router it cannot inspect", () => {
      const parent = Router();
      parent.use("/inner", Router());
      expect(() => collectRoutes(parent.stack as unknown as Layer[], "/api")).toThrow(
        /not a plain route/,
      );
    });
  });
});

/**
 * Personal access tokens (#562). Every route has exactly one set of allowed ways to sign in:
 * "public" (no sign-in), "session" (a signed-in browser or app) or "session or token" (also a
 * read-only personal access token). Routes are session-only unless TOKEN_ROUTES lists them, so a
 * new route is out of a token's reach until someone decides otherwise on purpose.
 */
type AuthKinds = "public" | "session" | "session or token";

function authKinds(r: RouteInfo, publicRoutes: Record<string, string>): AuthKinds {
  if (r.key in publicRoutes) return "public";
  return r.key in TOKEN_ROUTES ? "session or token" : "session";
}

describe("personal access tokens are limited to listed read routes (#562)", () => {
  const routes = apiRoutes();
  const tokenRoutes = routes.filter((r) => authKinds(r, PUBLIC_ROUTES) === "session or token");

  it("gives every route one set of allowed auth kinds", () => {
    const kinds = new Set(routes.map((r) => authKinds(r, PUBLIC_ROUTES)));
    expect([...kinds].sort()).toEqual(["public", "session", "session or token"]);
  });

  it("lists only real GET routes that require sign-in", () => {
    expect(tokenRoutes.map((r) => r.key).sort()).toEqual(Object.keys(TOKEN_ROUTES).sort());
    for (const r of tokenRoutes) {
      expect(r.key.startsWith("GET "), `${r.key} must be a read route`).toBe(true);
      expect(r.handlers.includes(requireAuth), `${r.key} must run requireAuth`).toBe(true);
    }
  });

  it("never opens account, billing, messages, notifications, admin or token management", () => {
    const closed = [
      "/api/admin/",
      "/api/billing",
      "/api/messages",
      "/api/notifications",
      "/api/push",
      "/api/payments",
      "/api/users/me/tokens",
      "/api/users/me/export",
      "/api/users/me/security-events",
      "/api/users/me/privacy",
      "/api/users/me/blocks",
      "/api/users/me/earnings",
    ];
    for (const r of tokenRoutes) {
      for (const prefix of closed) {
        expect(r.path.startsWith(prefix), `${r.key} must not be reachable with a token`).toBe(
          false,
        );
      }
    }
  });

  it("keeps routes that change things out of reach", () => {
    const writes = routes.filter((r) => !r.key.startsWith("GET "));
    for (const r of writes) expect(authKinds(r, PUBLIC_ROUTES)).not.toBe("session or token");
  });
});
