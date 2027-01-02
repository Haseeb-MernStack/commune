import type { RequestHandler } from "express";
import { env, isProd } from "../config/env.js";
import { isAiBot } from "../config/aiBots.js";
import { logger } from "../config/logger.js";
import { forbidden } from "../utils/errors.js";

/** Default for every API response: private and uncacheable. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * API paths (relative to `/api`) that a browser may legitimately write to from another site.
 * Keep this list short and give every entry a reason.
 *  - `/csp-report`: the browser sends Content-Security-Policy violation reports itself, and a
 *    report can be classed as cross-site. It carries no cookies and changes no account data.
 * The payment webhook is not listed because it is mounted outside this guard: it is called by the
 * payment provider's servers (no browser, no Sec-Fetch headers) and is checked by its signature.
 */
export const CROSS_SITE_WRITE_PATHS: readonly string[] = ["/csp-report"];

/**
 * Whether the browser's Fetch Metadata says a write must be refused. Browsers set `Sec-Fetch-Site`
 * themselves and page scripts cannot change it, so it is a second signal next to `Origin`.
 *  - `cross-site`: another site sent it, refused (except for the allow-listed paths).
 *  - `none`: the person typed or opened it in the browser itself. That is a navigation, so a
 *    write that claims it is refused.
 *  - `same-origin` and `same-site`: allowed.
 *  - missing or anything else (curl, server to server, older browsers): no opinion here; the
 *    Origin rules in `originGuard` still apply.
 */
export function refusedByFetchMetadata(
  method: string,
  site: string | undefined,
  path: string,
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  switch (site?.trim().toLowerCase()) {
    case "cross-site":
      return !CROSS_SITE_WRITE_PATHS.includes(path);
    case "none":
      return true;
    default:
      return false;
  }
}

/**
 * Defence in depth against cross-site request forgery, in two layers.
 *  1. Fetch Metadata (all environments): a write that the browser marks as cross-site is refused.
 *  2. Origin (production only, where CLIENT_ORIGIN is the real site address): a browser always
 *     sends an Origin header on a cross-site write, so a write from any origin other than our web
 *     app is refused. Requests without an Origin (server to server, curl) are not browsers and
 *     are left to the token checks.
 */
export const originGuard: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  if (refusedByFetchMetadata(req.method, req.get("sec-fetch-site"), req.path)) {
    logger.warn({ path: req.path }, "Blocked a write that the browser marked as cross-site");
    return next(forbidden("Request origin not allowed"));
  }
  if (!isProd) return next();
  const origin = req.get("origin");
  if (origin && origin !== env.CLIENT_ORIGIN) {
    logger.warn({ origin, path: req.path }, "Blocked write from an unexpected origin");
    return next(forbidden("Request origin not allowed"));
  }
  next();
};

/**
 * Refuses crawlers and agents run by AI companies, so posts, profiles and uploads are not
 * collected for model training or answered back by AI tools. This is enforced here, not just
 * requested in robots.txt. It stops declared bots only: a client that lies about its User-Agent
 * is limited by the rate limits instead.
 */
export const blockAiBots: RequestHandler = (req, res, next) => {
  if (!isAiBot(req.get("user-agent"))) return next();
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noai, noimageai, noindex" });
  res.status(403).json({
    error: "Automated access by AI crawlers and agents is not allowed.",
    code: "FORBIDDEN",
  });
};
