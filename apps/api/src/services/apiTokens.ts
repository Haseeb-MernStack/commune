import crypto from "node:crypto";
import mongoose from "mongoose";
import {
  MAX_ACTIVE_TOKENS,
  TOKEN_PREFIX,
  type ApiTokenDTO,
  type CreateApiTokenInput,
  type CreatedApiTokenDTO,
  type TokenScope,
} from "@commune/shared";
import { logger } from "../config/logger.js";
import { ApiToken } from "../models/ApiToken.js";
import { User } from "../models/User.js";
import { runInBackground } from "../utils/background.js";
import { badRequest, notFound } from "../utils/errors.js";
import type { ClientContext } from "../utils/clientInfo.js";
import { tokenCreatedMail } from "./emailTemplates.js";
import { reserveMail } from "./mailQuota.js";
import { sendMail } from "./mailService.js";
import { recordSecurityEvent } from "./securityEvents.js";

/** A token's last-use time is written at most this often. */
export const LAST_USED_EVERY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const hashToken = (secret: string) =>
  crypto.createHash("sha256").update(secret).digest("hex");

/** True when both hex hashes are equal, in time that does not depend on where they differ. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** `cmn_` plus 32 random bytes (256 bits) in URL-safe base64. */
export function generateTokenSecret(): string {
  return TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
}

interface Row {
  _id: mongoose.Types.ObjectId;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt?: Date | null;
}

const toDTO = (t: Row): ApiTokenDTO => ({
  id: t._id.toString(),
  name: t.name,
  prefix: t.prefix,
  scopes: t.scopes as TokenScope[],
  createdAt: t.createdAt.toISOString(),
  expiresAt: t.expiresAt.toISOString(),
  lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
});

const activeFilter = (userId: string, now: Date) => ({
  user: new mongoose.Types.ObjectId(userId),
  revokedAt: null,
  expiresAt: { $gt: now },
});

/** The owner's tokens that still work, newest first. Never includes the secret. */
export async function listTokens(userId: string, now = new Date()): Promise<ApiTokenDTO[]> {
  const rows = await ApiToken.find(activeFilter(userId, now))
    .sort({ _id: -1 })
    .limit(MAX_ACTIVE_TOKENS)
    .lean<Row[]>();
  return rows.map(toDTO);
}

/** Makes a token. The secret in the answer is the only copy there will ever be. */
export async function createToken(
  userId: string,
  input: CreateApiTokenInput,
  client?: ClientContext,
  now = new Date(),
): Promise<CreatedApiTokenDTO> {
  const active = await ApiToken.countDocuments(activeFilter(userId, now));
  if (active >= MAX_ACTIVE_TOKENS) {
    throw badRequest(
      `You can have up to ${MAX_ACTIVE_TOKENS} active tokens. Revoke one to create another.`,
    );
  }
  const secret = generateTokenSecret();
  const doc = await ApiToken.create({
    user: userId,
    name: input.name,
    tokenHash: hashToken(secret),
    prefix: secret.slice(0, TOKEN_PREFIX.length + 4),
    scopes: input.scopes,
    expiresAt: new Date(now.getTime() + input.expiresInDays * DAY_MS),
  });
  void recordSecurityEvent(userId, "token_created", client);
  runInBackground(
    () => notifyOwner(userId, input.name, input.scopes, doc.expiresAt),
    "new token notice",
  );
  return { ...toDTO(doc.toObject() as unknown as Row), token: secret };
}

/** Revokes one of the owner's tokens. It stops working at once. */
export async function revokeToken(
  userId: string,
  tokenId: string,
  client?: ClientContext,
): Promise<void> {
  if (!mongoose.isValidObjectId(tokenId)) throw notFound("Token not found");
  const res = await ApiToken.updateOne(
    {
      _id: new mongoose.Types.ObjectId(tokenId),
      user: new mongoose.Types.ObjectId(userId),
      revokedAt: null,
    },
    { $set: { revokedAt: new Date() } },
  );
  if (res.matchedCount === 0) throw notFound("Token not found");
  void recordSecurityEvent(userId, "token_revoked", client);
}

/**
 * Notes that a token was used, at most once per LAST_USED_EVERY_MS. The conditional update makes
 * that true across instances too: only the request that actually moves the time also writes the
 * security event, so a busy script adds one line an hour, not one per call.
 */
export async function touchToken(
  tokenId: mongoose.Types.ObjectId,
  userId: unknown,
  now = new Date(),
): Promise<void> {
  try {
    const res = await ApiToken.updateOne(
      {
        _id: tokenId,
        $or: [
          { lastUsedAt: null },
          { lastUsedAt: { $lt: new Date(now.getTime() - LAST_USED_EVERY_MS) } },
        ],
      },
      { $set: { lastUsedAt: now } },
    );
    if (res.modifiedCount === 1) await recordSecurityEvent(userId, "token_used");
  } catch (err) {
    logger.warn({ err }, "Could not record token use");
  }
}

/** Tells the owner by email that a token was made, so one made by someone else is noticed. */
async function notifyOwner(userId: string, name: string, scopes: string[], expiresAt: Date) {
  try {
    const user = await User.findById(userId).select("email username").lean();
    if (!user) return;
    await reserveMail({ kind: "alert" });
    await sendMail(tokenCreatedMail(user.email, user.username, name, scopes, expiresAt));
  } catch (err) {
    logger.warn({ err }, "Could not send the new token notice");
  }
}
