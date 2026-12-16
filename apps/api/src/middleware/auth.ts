import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { forbidden, unauthorized } from "../utils/errors.js";
import { cacheAccount, getCachedAccount, type AccountSnapshot } from "../services/accountCache.js";
import { isPlusActive } from "../utils/plan.js";
import { verifyAccessToken } from "../utils/tokens.js";

/** Verifies the access token. Stateless: no database lookup. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next(unauthorized("Missing access token"));
  try {
    req.userId = verifyAccessToken(header.slice(7));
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
    const user = await User.findById(userId).select("role banned emailVerified plusUntil").lean();
    if (!user) return null;
    account = {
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
