import { invalidateAccount } from "./accountCache.js";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type { Response } from "express";
import {
  isReservedUsername,
  type AuthResponse,
  type LoginInput,
  type RegisterInput,
  type VerificationRequiredResponse,
} from "@commune/shared";
import { env, isProd } from "../config/env.js";
import { PendingSignup } from "../models/PendingSignup.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { AppError, badRequest, conflict, forbidden, unauthorized } from "../utils/errors.js";
import { toSelfUser } from "../utils/serializers.js";
import { isDisposableEmail } from "./disposableEmail.js";
import { verifyGoogleIdToken, type GoogleProfile } from "./googleAuth.js";
import { sendVerificationEmail, sendVerificationEmailInBackground } from "./accountService.js";
import { reserveMail } from "./mailQuota.js";
import { verifyEmailMail } from "./emailTemplates.js";
import { sendMail } from "./mailService.js";
import { QuotaError } from "./quota.js";
import { logger } from "../config/logger.js";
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

// Used to keep login timing similar whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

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

async function issueSession(res: Response, user: Parameters<typeof toSelfUser>[0]) {
  const { token, hash } = generateRefreshToken();
  await RefreshToken.create({
    user: user._id,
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

const SIGNUP_TTL_MS = 24 * 60 * 60 * 1000;

/** Emails the confirmation link for a pending sign-up, using a fresh token. */
async function sendSignupLink(
  pending: { email: string; username: string },
  ip: string | undefined,
  passwordHash?: string,
) {
  // Checked first, so a refused request does not replace a link the person already has.
  await reserveMail({ kind: "verify_email", to: pending.email, ip });
  const { token, hash } = generateRefreshToken();
  await PendingSignup.updateOne(
    { email: text(pending.email) },
    {
      $set: {
        username: pending.username,
        tokenHash: hash,
        expiresAt: new Date(Date.now() + SIGNUP_TTL_MS),
        ...(passwordHash ? { passwordHash } : {}),
      },
    },
    // A resend must not create a sign-up that has no password.
    { upsert: Boolean(passwordHash) },
  );
  const link = `${env.CLIENT_ORIGIN}/verify-email?token=${token}`;
  try {
    await sendMail(verifyEmailMail(pending.email, pending.username, link));
  } catch (err) {
    logger.error({ err }, "Could not send the sign-up confirmation email");
    throw new AppError(
      502,
      "We could not send the confirmation email. Please try again in a moment.",
      "BAD_GATEWAY",
    );
  }
}

export async function register(
  input: RegisterInput,
  res: Response,
  ip?: string,
  client?: ClientContext,
): Promise<AuthResponse | VerificationRequiredResponse> {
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

  const passwordHash = await bcrypt.hash(input.password, 12);

  if (env.REQUIRE_VERIFIED_EMAIL) {
    // Nothing becomes an account until the address is confirmed. A second sign-up with the same
    // address replaces the first, so whoever owns the inbox and signs up last decides the
    // password, and an earlier attempt by someone else cannot be completed by them.
    await sendSignupLink({ email: input.email, username: input.username }, ip, passwordHash);
    return { verificationRequired: true, email: input.email };
  }

  const user = await User.create({
    username: input.username,
    email: input.email,
    passwordHash,
  });
  sendVerificationEmailInBackground(user, ip);
  await recordSecurityEvent(user._id, "account_created", client);
  return issueSession(res, user);
}

/**
 * Opens the link of a pending sign-up: creates the account with a confirmed address and signs
 * the person in. Returns null when the token belongs to something else (an existing account that
 * still has to confirm its address), so the caller can try that path.
 */
export async function confirmSignup(
  raw: string,
  res: Response,
  client?: ClientContext,
): Promise<AuthResponse | null> {
  const pending = await PendingSignup.findOneAndDelete({ tokenHash: hashToken(raw) });
  if (!pending) return null;
  if (pending.expiresAt.getTime() < Date.now()) {
    throw badRequest("This link is invalid or has expired");
  }
  const taken = await User.exists({
    $or: [{ email: pending.email }, { username: pending.username }],
  }).collation({ locale: "en", strength: 2 });
  if (taken) {
    throw conflict(
      "That email or username has been taken since you signed up. Sign up again with a different username.",
      "EMAIL_TAKEN",
    );
  }
  const user = await User.create({
    username: pending.username,
    email: pending.email,
    passwordHash: pending.passwordHash,
    emailVerified: true,
  });
  await recordSecurityEvent(user._id, "account_created", client);
  await recordSecurityEvent(user._id, "email_verified", client);
  return issueSession(res, user);
}

/**
 * Sends a new confirmation link to an address that has not confirmed yet: a pending sign-up, or
 * an account made before confirmation was required. Answers the same for every address, so it
 * cannot be used to find out which emails have accounts.
 */
export async function requestVerification(email: string, ip?: string): Promise<void> {
  try {
    const pending = await PendingSignup.findOne({ email: text(email) }).lean();
    if (pending) {
      await sendSignupLink(pending, ip);
      return;
    }
    const user = await User.findOne({ email: text(email), emailVerified: false, banned: false })
      .select("email username")
      .lean();
    if (user) await sendVerificationEmail(user, ip);
  } catch (err) {
    if (err instanceof QuotaError) logger.warn({ ip }, "Verification email skipped: limit reached");
    else logger.error({ err }, "Could not send a new verification link");
  }
}

const MAX_FAILED_LOGINS = 8;
const LOCK_MS = 15 * 60 * 1000;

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
  const locked = Boolean(user?.lockUntil && user.lockUntil.getTime() > Date.now());
  // Always compare, even for unknown or locked accounts, so timing reveals nothing.
  const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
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
  if (env.REQUIRE_VERIFIED_EMAIL && !user.emailVerified) {
    // The password was right, so this reveals nothing to someone who does not own the account.
    throw new AppError(
      403,
      "Confirm your email address to sign in. Check your inbox, or ask for a new link.",
      "EMAIL_NOT_VERIFIED",
    );
  }
  await recordSecurityEvent(user._id, "sign_in", client);
  return issueSession(res, user);
}

/** Rotates the refresh token: the presented token is consumed and a new one issued. */
export async function refresh(presented: string | undefined, res: Response) {
  if (!presented) throw unauthorized("No session");
  const record = await RefreshToken.findOneAndDelete({ tokenHash: hashToken(presented) });
  if (!record || record.expiresAt.getTime() < Date.now()) {
    clearRefreshCookie(res);
    throw unauthorized("Session expired");
  }
  const user = await User.findById(record.user);
  if (!user || user.banned || (env.REQUIRE_VERIFIED_EMAIL && !user.emailVerified)) {
    clearRefreshCookie(res);
    throw unauthorized("Session expired");
  }
  return issueSession(res, user);
}

export async function logout(presented: string | undefined, res: Response) {
  if (presented) await RefreshToken.deleteOne({ tokenHash: hashToken(presented) });
  clearRefreshCookie(res);
}

/** Accounts created with Google get a random password nobody knows, so password login is off. */
const randomPasswordHash = () => bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12);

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
