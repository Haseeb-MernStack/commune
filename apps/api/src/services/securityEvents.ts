import mongoose from "mongoose";
import type { Page, SecurityEventDTO, SecurityEventType } from "@commune/shared";
import { lightWrite } from "../config/lightWrite.js";
import { logger } from "../config/logger.js";
import { SecurityEvent } from "../models/SecurityEvent.js";
import type { ClientContext } from "../utils/clientInfo.js";

/**
 * Notes something security relevant that happened to an account, for the owner to see in
 * Settings. Never throws and never makes the caller wait on a failure: a missing log line must
 * not stop anyone signing in. Callers do not need to await it, but may.
 */
export async function recordSecurityEvent(
  userId: unknown,
  type: SecurityEventType,
  client?: ClientContext,
): Promise<void> {
  try {
    await SecurityEvent.insertMany(
      [
        {
          user: userId,
          type,
          ip: client?.ip ?? null,
          device: client?.device ?? "Unknown device",
        },
      ],
      // Losing one line of an activity list is harmless: lighter write (docs/DATABASE.md).
      lightWrite<mongoose.InsertManyOptions>(),
    );
  } catch (err) {
    logger.warn({ err, type }, "Could not record a security event");
  }
}

const PAGE_SIZE = 20;

/** The owner's own events, newest first. */
export async function listSecurityEvents(
  userId: string,
  cursor?: string,
): Promise<Page<SecurityEventDTO>> {
  const filter: Record<string, unknown> = { user: new mongoose.Types.ObjectId(userId) };
  // Turned into an ObjectId, so only a real id can ever reach the query.
  if (cursor && mongoose.isValidObjectId(cursor)) {
    filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  }
  const rows = await SecurityEvent.find(filter)
    .sort({ _id: -1 })
    .limit(PAGE_SIZE + 1)
    .lean();
  const hasMore = rows.length > PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
  return {
    items: page.map((e) => ({
      id: e._id.toString(),
      type: e.type as SecurityEventType,
      ip: e.ip ?? null,
      device: e.device ?? "Unknown device",
      createdAt: new Date(e.createdAt).toISOString(),
    })),
    nextCursor: hasMore ? page[page.length - 1]!._id.toString() : null,
  };
}
