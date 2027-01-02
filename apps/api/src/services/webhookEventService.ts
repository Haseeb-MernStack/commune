import crypto from "node:crypto";
import { WebhookEvent } from "../models/WebhookEvent.js";
import type { WebhookEvent as ParsedEvent } from "./paymentService.js";

export type PaymentEvent = Exclude<ParsedEvent, { kind: "ignored" }>;

/**
 * The oldest event that is still accepted. Lemon Squeezy signs no delivery time, only the
 * `updated_at` of the order or subscription, so that is what is checked. The window is wide enough
 * to resend a failed event by hand, and shorter than the time events are remembered, so an event
 * can never be replayed after its row has expired.
 */
export const WEBHOOK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * A delivery that has held an event this long has crashed, and a retry may take over. Shorter than
 * the provider's last retry (30 seconds after the first delivery).
 */
export const CLAIM_TIMEOUT_MS = 20_000;

export function isTooOld(event: PaymentEvent, now = Date.now()): boolean {
  // Orders sent by Lemon Squeezy always have a date; without one there is no age to check.
  return event.updatedAt !== undefined && now - event.updatedAt.getTime() > WEBHOOK_MAX_AGE_MS;
}

export type Claim =
  | { state: "claimed"; eventHash: string; claimedAt: Date }
  /** Already applied: nothing to do. */
  | { state: "duplicate" }
  /** Another delivery of the same event is being applied right now. */
  | { state: "busy" };

/**
 * Takes an event for processing. The unique index on `eventHash` lets only one delivery win; an
 * event that failed, or whose delivery crashed, can be taken again.
 */
export async function claimEvent(rawBody: Buffer, event: PaymentEvent): Promise<Claim> {
  const eventHash = crypto.createHash("sha256").update(rawBody).digest("hex");
  const claimedAt = new Date();
  try {
    await WebhookEvent.findOneAndUpdate(
      {
        eventHash,
        $or: [
          { status: "failed" },
          {
            status: "processing",
            claimedAt: { $lt: new Date(claimedAt.getTime() - CLAIM_TIMEOUT_MS) },
          },
        ],
      },
      {
        $set: { status: "processing", claimedAt },
        $setOnInsert: {
          kind: event.kind,
          subjectId: event.kind === "subscription" ? event.subscriptionId : event.orderId,
          fullRefund: event.kind === "refunded" && event.full,
        },
      },
      { upsert: true },
    );
    return { state: "claimed", eventHash, claimedAt };
  } catch (err) {
    // The row exists and cannot be taken, so the upsert tried to insert a second one.
    if ((err as { code?: number }).code !== 11000) throw err;
  }
  const processed = await WebhookEvent.exists({ eventHash, status: "processed" });
  return { state: processed ? "duplicate" : "busy" };
}

/** Closes a claim. Does nothing if another delivery has taken the event over since. */
export async function finishEvent(
  claim: Extract<Claim, { state: "claimed" }>,
  status: "processed" | "failed",
): Promise<void> {
  await WebhookEvent.updateOne(
    { eventHash: claim.eventHash, claimedAt: claim.claimedAt },
    { $set: { status } },
  );
}

/** Whether a full refund of this order has been received, even if it is still being applied. */
export async function isOrderRefunded(orderId: string): Promise<boolean> {
  return Boolean(await WebhookEvent.exists({ subjectId: String(orderId), fullRefund: true }));
}
