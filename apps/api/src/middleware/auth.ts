import type { Request, RequestHandler } from "express";
import { TOKEN_PREFIX } from "@commune/shared";
import { env } from "../config/env.js";
import { scopeForRoute } from "../config/tokenScopes.js";
import { ApiToken } from "../models/ApiToken.js";
import { User } from "../models/User.js";
import { AppError, forbidden, unauthorized } from "../utils/errors.js";
import { hashToken, sameHash, touchToken } from "../services/apiTokens.js";
import { cache, KEY_PREFIX } from "../services/cache.js";
import { cacheAccount, getCachedAccount, type AccountSnapshot } from "../services/accountCache.js";
import { isPlusActive } from "../utils/plan.js";
import { verifyAccessToken } from "../utils/tokens.js";

/** Most requests one personal access token may make in a minute. */
export const TOKEN_REQUESTS_PER_MINUTE = 120;

/**
 * A personal access token (`cmn_...`). Everything that can go wrong is the same 401 for the
 * caller (unknown, revoked and expired look alike), and a token only ever reaches the routes in
 * the allow-list in config/tokenScopes.ts, with the scope that route needs.
 */
async function authenticateToken(req: Request, secret: string): Promise<void> {
  const hash = hashToken(secret);
  const token = await ApiToken.findOne({ tokenHash: hash }).lean();
  const now = new Date();
  if (!token || !sameHash(token.tokenHash, hash) || token.revokedAt || token.expiresAt <= now) {
    throw unauthorized("Invalid or expired access token");
  }

  // Not found in the allow-list, or the scope is missing: nothing else about the route is revealed.
  const needed = scopeForRoute(req.method, `${req.baseUrl}${req.route?.path ?? ""}`);
  if (!needed || !token.scopes.includes(needed)) {
    throw forbidden("This token cannot be used for this request");
  }

  const used = await cache.incr(`${KEY_PREFIX}token-rate:${token._id}`, 60);
  if (used > TOKEN_REQUESTS_PER_MINUTE) {
    throw new AppError(429, "Too many requests for this token, slow down.");
  }

  // A suspended or deleted account loses its tokens at once, like its sessions.
  req.userId = String(token.user);
  const account = await loadAccount(req);
  if (!account) throw unauthorized("Invalid or expired access token");
  if (account.banned) throw forbidden("This account has been suspended");

  req.authKind = "token";
  req.tokenScopes = token.scopes;
  void touchToken(token._id, token.user);
}

/**
 * Verifies the access token. A session token is checked without a database lookup; a personal
 * access token (`cmn_...`) is looked up by its hash and limited to its scopes.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next(unauthorized("Missing access token"));
  const value = header.slice(7);

  if (value.startsWith(TOKEN_PREFIX)) {
    authenticateToken(req, value).then(() => next(), next);
    return;
  }
  try {
    req.userId = verifyAccessToken(value);
    req.authKind = "session";
    next();
  } catch {
    next(unauthorized("Invalid or expired access token"));
  }
};

/**
 * The signed-in account's authorization fields, loaded at most once per request (and from a
 * ten second per-instance memory between requests, see services/accountCache.ts). Every
 * middleware that needs them goes through here; handlers should read req.account instead of
 * querying the database for the same fields.
 */
async function loadAccount(req: Parameters<RequestHandler>[0]): Promise<AccountSnapshot | null> {
  if (req.account) return req.account;
  const userId = String(req.userId);
  let account = getCachedAccount(userId);
  if (!account) {
    const user = await User.findById(userId)
      .select("username role banned emailVerified plusUntil")
      .lean();
    if (!user) return null;
    account = {
      username: user.username,
      role: user.role === "admin" ? "admin" : "user",
      banned: Boolean(user.banned),
      emailVerified: Boolean(user.emailVerified),
      plusUntil: user.plusUntil ?? null,
    };
    cacheAccount(userId, account);
  }
  req.account = account;
  return account;
}

/**
 * Use after requireAuth on routes that change things. Looks the user up so that suspended
 * accounts are blocked within seconds instead of when their access token expires, and so
 * req.userRole and req.account are available to later middleware and handlers.
 */
export const requireActive: RequestHandler = async (req, _res, next) => {
  try {
    const account = await loadAccount(req);
    if (!account) return next(unauthorized("Account not found"));
    if (account.banned) return next(forbidden("This account has been suspended"));
    if (env.REQUIRE_VERIFIED_EMAIL && !account.emailVerified) {
      return next(forbidden("Verify your email address to do this"));
    }
    req.userRole = account.role;
    next();
  } catch (err) {
    next(err);
  }
};

/** Use after requireActive. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.userRole !== "admin") return next(forbidden("Admins only"));
  next();
};

/** Use after requireAuth on Commune Plus features. Reuses the account requireActive loaded. */
export const requirePlus: RequestHandler = async (req, _res, next) => {
  try {
    const account = await loadAccount(req);
    if (!account || account.banned || !isPlusActive(account.plusUntil)) {
      return next(forbidden("Commune Plus is required"));
    }
    next();
  } catch (err) {
    next(err);
  }
};
