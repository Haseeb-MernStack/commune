import { recordSecurityEvent } from "./securityEvents.js";
import type { ClientContext } from "../utils/clientInfo.js";
import type { Types } from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AuthToken } from "../models/AuthToken.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { invalidateAccount } from "./accountCache.js";
import { badRequest } from "../utils/errors.js";
import { hashPassword } from "../utils/password.js";
import { QuotaError } from "./quota.js";
import { reserveMail } from "./mailQuota.js";
import { generateRefreshToken, hashToken } from "../utils/tokens.js";
import { resetPasswordMail, verifyEmailMail } from "./emailTemplates.js";
import { sendMail } from "./mailService.js";

type Purpose = "verify_email" | "reset_password";

const TTL_MS: Record<Purpose, number> = {
  verify_email: 24 * 60 * 60 * 1000,
  reset_password: 60 * 60 * 1000,
};

/** Replaces any earlier token of this kind for the user and returns the new raw token. */
async function createToken(userId: Types.ObjectId, purpose: Purpose) {
  const { token, hash } = generateRefreshToken();
  await AuthToken.deleteMany({ user: userId, purpose });
  await AuthToken.create({
    user: userId,
    purpose,
    tokenHash: hash,
    expiresAt: new Date(Date.now() + TTL_MS[purpose]),
  });
  return token;
}

/** Consumes a token (single use). Returns the user id, or throws if unknown or expired. */
async function consumeToken(raw: string, purpose: Purpose) {
  const record = await AuthToken.findOneAndDelete({ tokenHash: hashToken(raw), purpose });
  if (!record || record.expiresAt.getTime() < Date.now()) {
    throw badRequest("This link is invalid or has expired");
  }
  return record.user;
}

interface Recipient {
  _id: Types.ObjectId;
  email: string;
  username: string;
}

export async function sendVerificationEmail(user: Recipient, ip?: string) {
  // Checked first, so a refused request does not replace a link the person already has.
  await reserveMail({ kind: "verify_email", to: user.email, ip });
  const token = await createToken(user._id, "verify_email");
  const link = `${env.CLIENT_ORIGIN}/verify-email?token=${token}`;
  await sendMail(verifyEmailMail(user.email, user.username, link));
}

/** For flows where the caller must not wait on, or learn about, email delivery. */
export function sendVerificationEmailInBackground(user: Recipient, ip?: string) {
  sendVerificationEmail(user, ip).catch((err: unknown) =>
    err instanceof QuotaError
      ? logger.warn({ ip }, "Verification email skipped: email limit reached")
      : logger.error({ err }, "Could not send verification email"),
  );
}

export async function verifyEmail(raw: string, client?: ClientContext) {
  const userId = await consumeToken(raw, "verify_email");
  await User.updateOne({ _id: userId }, { $set: { emailVerified: true } });
  invalidateAccount(userId);
  await recordSecurityEvent(userId, "email_verified", client);
}

async function sendPasswordReset(
  user: { _id: Types.ObjectId; email: string; username: string },
  ip?: string,
) {
  await reserveMail({ kind: "reset_password", to: user.email, ip });
  const token = await createToken(user._id, "reset_password");
  const link = `${env.CLIENT_ORIGIN}/reset-password?token=${token}`;
  await sendMail(resetPasswordMail(user.email, user.username, link));
}

/**
 * After a successful account lookup, the response takes at least this long, so a known address
 * (which does the quota check, token write and mail send) and an unknown one look alike. This
 * narrows the timing gap; it does not close it. A lookup failure bypasses this floor.
 */
const MIN_FORGOT_RESPONSE_MS = 2000;

async function padResponseTime(startedAt: number) {
  const wait = MIN_FORGOT_RESPONSE_MS - (Date.now() - startedAt);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

/**
 * After a successful account lookup, this resolves with the same response whether or not the
 * email belongs to an account. For a known account, reset work is awaited before the answer so
 * the link is written and sent while the function is still running. Errors in that work are
 * logged and suppressed. A failed account lookup propagates through the route's normal error
 * handling, so this response and timing guarantee do not apply.
 */
export async function requestPasswordReset(email: string, ip?: string) {
  const startedAt = Date.now();
  const user = await User.findOne({ email }).select("email username banned").lean();
  if (user && !user.banned) {
    try {
      await sendPasswordReset(user, ip);
    } catch (err: unknown) {
      if (err instanceof QuotaError) logger.warn("Reset email skipped: limit");
      else logger.error({ err }, "Could not send password reset email");
    }
  }
  await padResponseTime(startedAt);
}

export async function resetPassword(raw: string, password: string, client?: ClientContext) {
  const userId = await consumeToken(raw, "reset_password");
  const passwordHash = await hashPassword(password);
  // Receiving the email also proves the mailbox is theirs, so mark it verified.
  await User.updateOne(
    { _id: userId },
    { $set: { passwordHash, emailVerified: true, failedLogins: 0, lockUntil: null } },
  );
  invalidateAccount(userId);
  // Sign the account out everywhere: a reset usually means someone else may have had access.
  await RefreshToken.deleteMany({ user: userId });
  // Any other pending reset links for this account are now useless.
  await AuthToken.deleteMany({ user: userId, purpose: "reset_password" });
  await recordSecurityEvent(userId, "password_reset", client);
}
