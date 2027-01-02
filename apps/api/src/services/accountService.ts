import { recordSecurityEvent } from "./securityEvents.js";
import type { ClientContext } from "../utils/clientInfo.js";
import type { Types } from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AuthToken } from "../models/AuthToken.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { invalidateAccount } from "./accountCache.js";
import { runInBackground } from "../utils/background.js";
import { badRequest } from "../utils/errors.js";
import { hashPassword } from "../utils/password.js";
import { QuotaError } from "./quota.js";
import { reserveMail } from "./mailQuota.js";
import { generateRefreshToken, hashToken } from "../utils/tokens.js";
import { passwordChangedMail, resetPasswordMail, verifyEmailMail } from "./emailTemplates.js";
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
  runInBackground(
    () =>
      sendMail(verifyEmailMail(user.email, user.username, link)).catch((err: unknown) =>
        logger.error({ err }, "Could not send verification email"),
      ),
    "verification email",
  );
}

/** For flows where the caller must not wait on, or learn about, email delivery. */
export function sendVerificationEmailInBackground(user: Recipient, ip?: string) {
  runInBackground(
    () =>
      sendVerificationEmail(user, ip).catch((err: unknown) =>
        err instanceof QuotaError
          ? logger.warn({ ip }, "Verification email skipped: email limit reached")
          : logger.error({ err }, "Could not prepare verification email"),
      ),
    "verification email",
  );
}

export async function verifyEmail(raw: string, client?: ClientContext) {
  const userId = await consumeToken(raw, "verify_email");
  await User.updateOne({ _id: userId }, { $set: { emailVerified: true } });
  invalidateAccount(userId);
  await recordSecurityEvent(userId, "email_verified", client);
}

/** Always resolves, whether or not the email belongs to an account (no account discovery). */
export async function requestPasswordReset(email: string, ip?: string) {
  const user = await User.findOne({ email }).select("email username banned").lean();
  if (!user || user.banned) return;
  try {
    await reserveMail({ kind: "reset_password", to: user.email, ip });
  } catch (err) {
    // Same answer as success, so the limit cannot be used to discover which emails have accounts.
    if (err instanceof QuotaError) return void logger.warn({ ip }, "Reset email skipped: limit");
    throw err;
  }
  const token = await createToken(user._id, "reset_password");
  const link = `${env.CLIENT_ORIGIN}/reset-password?token=${token}`;
  runInBackground(
    () =>
      sendMail(resetPasswordMail(user.email, user.username, link)).catch((err: unknown) =>
        logger.error({ err }, "Could not send password reset email"),
      ),
    "password reset email",
  );
}

/**
 * Tells the owner by email that the password changed, so a change by someone else is noticed. The
 * limit per visitor is left out on purpose: whoever makes the change could use it up beforehand
 * to keep this email from going out.
 */
export function sendPasswordChangedNotice(user: Recipient, client?: ClientContext) {
  const mail = passwordChangedMail(
    user.email,
    user.username,
    new Date(),
    client?.device ?? "an unknown device",
  );
  runInBackground(
    () =>
      reserveMail({ kind: "password_changed", to: user.email })
        .then(() => sendMail(mail))
        .catch((err: unknown) =>
          err instanceof QuotaError
            ? logger.warn("Password changed email skipped: email limit reached")
            : logger.error({ err }, "Could not send password changed email"),
        ),
    "password changed email",
  );
}

export async function resetPassword(raw: string, password: string, client?: ClientContext) {
  const userId = await consumeToken(raw, "reset_password");
  const passwordHash = await hashPassword(password);
  // Receiving the email also proves the mailbox is theirs, so mark it verified.
  await User.updateOne(
    { _id: userId },
    {
      $set: { passwordHash, emailVerified: true, failedLogins: 0, lockUntil: null },
      $inc: { sessionVersion: 1 },
    },
  );
  invalidateAccount(userId);
  // Sign the account out everywhere: a reset usually means someone else may have had access.
  await RefreshToken.deleteMany({ user: userId });
  // Any other pending reset links for this account are now useless.
  await AuthToken.deleteMany({ user: userId, purpose: "reset_password" });
  await recordSecurityEvent(userId, "password_reset", client);
}
