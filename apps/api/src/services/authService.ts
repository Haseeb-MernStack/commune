import { Types } from "mongoose";
import { invalidateAccount } from "./accountCache.js";
import crypto from "node:crypto";
import type { Response } from "express";
import {
  isReservedUsername,
  type AuthResponse,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterInput,
} from "@commune/shared";
import { env, isProd } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AuthToken } from "../models/AuthToken.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { AppError, badRequest, conflict, forbidden, unauthorized } from "../utils/errors.js";
import { dummyHash, hashPassword, needsRehash, verifyPassword } from "../utils/password.js";
import { toSelfUser } from "../utils/serializers.js";
import { isDisposableEmail } from "./disposableEmail.js";
import { verifyGoogleIdToken, type GoogleProfile } from "./googleAuth.js";
import { sendPasswordChangedNotice, sendVerificationEmailInBackground } from "./accountService.js";
import { recordSecurityEvent } from "./securityEvents.js";
import type { ClientContext } from "../utils/clientInfo.js";
import { generateRefreshToken, hashToken, signAccessToken } from "../utils/tokens.js";

export const REFRESH_COOKIE = "commune_rt";
const COOKIE_PATH = "/api/auth";
/**
 * A value that must be plain text before it goes into a database filter. The request bodies are
 * validated already; this makes it certain at the query, so an object such as `{ "$ne": "" }`
 * can never be read as an operator.
 */
function text(value: unknown): string {
  if (typeof value !== "string") throw badRequest("Invalid value");
  return value;
}

function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
}

/** Two tabs refreshing together present the same token within moments of each other. */
const REUSE_GRACE_MS = 10_000;
/** How long a swapped-out token is remembered, which is how long a replay can be recognised. */
const USED_TOKEN_KEEP_MS = 24 * 60 * 60 * 1000;

async function issueSession(
  res: Response,
  user: Parameters<typeof toSelfUser>[0] & { sessionVersion?: number | null },
  family: Types.ObjectId = new Types.ObjectId(),
) {
  const { token, hash } = generateRefreshToken();
  await RefreshToken.create({
    user: user._id,
    family,
    sessionVersion: user.sessionVersion ?? 0,
    tokenHash: hash,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
  });
  setRefreshCookie(res, token);
  const body: AuthResponse = {
    user: toSelfUser(user),
    accessToken: signAccessToken(user._id.toString()),
  };
  return body;
}

export async function register(
  input: RegisterInput,
  res: Response,
  ip?: string,
  client?: ClientContext,
) {
  if (isDisposableEmail(input.email)) {
    throw badRequest("Please use a permanent email address");
  }

  // One account holding either value is enough: chaining .or() onto { email } would AND them.
  const existing = await User.findOne({
    $or: [{ email: input.email }, { username: input.username }],
  })
    .collation({ locale: "en", strength: 2 })
    .lean();
  if (existing) throw conflict("Email or username is already taken", "EMAIL_TAKEN");

  const passwordHash = await hashPassword(input.password);
  const user = await User.create({
    username: input.username,
    email: input.email,
    passwordHash,
  });
  sendVerificationEmailInBackground(user, ip);
  await recordSecurityEvent(user._id, "account_created", client);
  return issueSession(res, user);
}

const MAX_FAILED_LOGINS = 8;
const LOCK_MS = 15 * 60 * 1000;

const isLocked = (user: { lockUntil?: Date | null }) =>
  Boolean(user.lockUntil && user.lockUntil.getTime() > Date.now());

/** Counts a wrong password in the database (works across serverless instances) and locks after too many. */
async function recordFailedLogin(userId: unknown, client?: ClientContext) {
  const updated = await User.findOneAndUpdate(
    { _id: userId },
    { $inc: { failedLogins: 1 } },
    { returnDocument: "after" },
  ).select("+failedLogins");
  if (updated && (updated.failedLogins ?? 0) >= MAX_FAILED_LOGINS) {
    await User.updateOne(
      { _id: userId },
      { $set: { failedLogins: 0, lockUntil: new Date(Date.now() + LOCK_MS) } },
    );
    await recordSecurityEvent(userId, "account_locked", client);
  }
}

export async function login(input: LoginInput, res: Response, client?: ClientContext) {
  const user = await User.findOne({ email: text(input.email) }).select(
    "+passwordHash +failedLogins +lockUntil",
  );
  const locked = Boolean(user && isLocked(user));
  // Always compare, even for unknown or locked accounts, so timing reveals nothing.
  const ok = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash()));
  if (!user || locked || !ok) {
    if (user && !locked) await recordFailedLogin(user._id, client);
    // The same answer in every case, so it cannot be used to find out which emails exist or
    // which accounts are locked.
    throw unauthorized("Invalid email or password");
  }
  if ((user.failedLogins ?? 0) > 0 || user.lockUntil) {
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockUntil: null } });
  }
  // Checked after the password so the message can't be used to discover which emails exist.
  if (user.banned) throw forbidden("This account has been suspended");
  await recordSecurityEvent(user._id, "sign_in", client);
  await upgradePasswordHash(user._id, user.passwordHash, input.password);
  return issueSession(res, user);
}

/**
 * After a correct password, replaces an older hash (bcrypt, or scrypt with a lower cost) with a
 * current one. Only the stored hash that was just verified is replaced, so a password changed in
 * the meantime is never overwritten. A failure here never stops the sign-in.
 */
async function upgradePasswordHash(userId: unknown, current: string, password: string) {
  if (!needsRehash(current)) return;
  try {
    await User.updateOne(
      { _id: userId, passwordHash: current },
      { $set: { passwordHash: await hashPassword(password) } },
    );
  } catch (err) {
    logger.warn({ err }, "Could not upgrade a password hash");
  }
}

/**
 * Changes the password of a signed-in person and ends every session but the one created here.
 * An open session alone is not enough: the current password is asked for, and wrong guesses count
 * towards the same lock as sign-in, so this route gives nobody extra tries.
 */
export async function changePassword(
  userId: string,
  input: ChangePasswordInput,
  res: Response,
  client?: ClientContext,
) {
  const user = await User.findById(userId).select("+passwordHash +failedLogins +lockUntil");
  if (!user) throw unauthorized("Account not found");
  const locked = isLocked(user);
  if (locked || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
    if (!locked) await recordFailedLogin(user._id, client);
    // 403, not 401: the web app answers a 401 by refreshing and sending the request again, which
    // would count every wrong password twice.
    throw forbidden("That password is not correct");
  }
  const passwordHash = await hashPassword(input.newPassword);
  // Before the change: when this fails nothing has changed yet and the person can try again.
  await AuthToken.deleteMany({ user: user._id, purpose: "reset_password" });
  const sessionVersion = (user.sessionVersion ?? 0) + 1;
  // Only the hash that was just checked is replaced, so a reset in the meantime is never undone.
  const updated = await User.updateOne(
    { _id: user._id, passwordHash: user.passwordHash },
    {
      $set: {
        passwordHash,
        failedLogins: 0,
        lockUntil: null,
        sessionVersion,
      },
    },
  );
  if (updated.matchedCount === 0) {
    throw conflict("Your password was changed somewhere else. Log in again.");
  }
  user.sessionVersion = sessionVersion;
  // The new version already ended the old sessions, so a failure here only leaves rows behind until
  // they expire. It must not hide from the person that their password did change.
  await RefreshToken.deleteMany({ user: user._id }).catch((err: unknown) =>
    logger.warn({ err }, "Could not delete the sessions from before a password change"),
  );
  await recordSecurityEvent(user._id, "password_changed", client);
  sendPasswordChangedNotice(user, client);
  return issueSession(res, user);
}

/** False for a session from before the password was last changed. */
const isCurrentSession = (
  session: { sessionVersion?: number | null },
  user: { sessionVersion?: number | null },
) => (session.sessionVersion ?? 0) === (user.sessionVersion ?? 0);

/**
 * Rotates the refresh token: the presented token is marked used and a new one issued in the same
 * family. Presenting a used token again means two parties hold it, so after a short grace period
 * (for two tabs refreshing at once) the whole family is revoked and the person signs in again.
 */
export async function refresh(
  presented: string | undefined,
  res: Response,
  client?: ClientContext,
) {
  if (!presented) throw unauthorized("No session");
  const tokenHash = hashToken(presented);
  const now = Date.now();

  // One atomic step: only the first request to present a token gets it back.
  const record = await RefreshToken.findOneAndUpdate(
    { tokenHash, usedAt: null },
    [
      {
        $set: {
          usedAt: new Date(now),
          expiresAt: { $min: ["$expiresAt", new Date(now + USED_TOKEN_KEEP_MS)] },
        },
      },
    ],
    { updatePipeline: true },
  );

  if (!record) {
    const earlier = await RefreshToken.findOne({ tokenHash });
    if (earlier?.usedAt) {
      const family = earlier.family ?? earlier._id;
      if (now - earlier.usedAt.getTime() > REUSE_GRACE_MS) {
        await RefreshToken.deleteMany({ $or: [{ family }, { _id: family }] });
        await recordSecurityEvent(earlier.user, "refresh_reuse", client);
        clearRefreshCookie(res);
        throw unauthorized("Session expired");
      }
      // A near-simultaneous request: the other tab already holds the new token, so give this
      // one its own in the same family rather than signing both out.
      const user = await User.findById(earlier.user);
      if (
        user &&
        !user.banned &&
        isCurrentSession(earlier, user) &&
        earlier.expiresAt.getTime() > now
      ) {
        return issueSession(res, user, family);
      }
    }
    clearRefreshCookie(res);
    throw unauthorized("Session expired");
  }

  const user = await User.findById(record.user);
  if (record.expiresAt.getTime() < now || !user || user.banned || !isCurrentSession(record, user)) {
    clearRefreshCookie(res);
    throw unauthorized("Session expired");
  }
  return issueSession(res, user, record.family ?? record._id);
}

export async function logout(presented: string | undefined, res: Response) {
  if (presented) await RefreshToken.deleteOne({ tokenHash: hashToken(presented) });
  clearRefreshCookie(res);
}

/** Accounts created with Google get a random password nobody knows, so password login is off. */
const randomPasswordHash = () => hashPassword(crypto.randomBytes(32).toString("hex"));

async function uniqueUsername(profile: GoogleProfile): Promise<string> {
  const raw = profile.name ?? profile.email.split("@")[0] ?? "";
  let base = raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 16);
  if (base.length < 3) base = "user";
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate =
      attempt === 0 ? base : `${base}${crypto.randomInt(0, 10000).toString().padStart(4, "0")}`;
    const taken = await User.exists({ username: candidate }).collation({
      locale: "en",
      strength: 2,
    });
    if (!taken && !isReservedUsername(candidate)) return candidate;
  }
  return `user${crypto.randomBytes(5).toString("hex")}`;
}

/** Sign in, or sign up, with a Google ID token. */
export async function loginWithGoogle(credential: string, res: Response, client?: ClientContext) {
  if (!env.GOOGLE_CLIENT_ID) throw new AppError(503, "Google sign-in is not set up");
  const google = await verifyGoogleIdToken(credential);

  let user = await User.findOne({ googleId: text(google.sub) });
  let created = false;
  if (!user) {
    const existing = await User.findOne({ email: google.email });
    if (existing) {
      existing.googleId = google.sub;
      if (!existing.emailVerified) {
        // Someone may have registered this address with a password before its real owner
        // arrived. Google just proved ownership, so cancel any password and sessions that
        // were set up without that proof.
        existing.passwordHash = await randomPasswordHash();
        existing.sessionVersion = (existing.sessionVersion ?? 0) + 1;
        existing.emailVerified = true;
        await RefreshToken.deleteMany({ user: existing._id });
      }
      await existing.save();
      invalidateAccount(existing._id);
      user = existing;
    } else {
      user = await User.create({
        username: await uniqueUsername(google),
        email: google.email,
        passwordHash: await randomPasswordHash(),
        googleId: google.sub,
        emailVerified: true,
      });
      created = true;
    }
  }
  if (user.banned) throw forbidden("This account has been suspended");
  await recordSecurityEvent(user._id, created ? "account_created" : "sign_in", client);
  return issueSession(res, user);
}
