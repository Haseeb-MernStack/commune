import { Schema, model } from "mongoose";

/** How long an event is remembered. Must stay longer than WEBHOOK_MAX_AGE_MS. */
export const WEBHOOK_EVENT_RETENTION_DAYS = 90;

/**
 * One row per payment event received from Lemon Squeezy, so an event delivered twice is applied
 * once. Holds no buyer details and no payload, only a hash of it.
 */
const webhookEventSchema = new Schema(
  {
    // Lemon Squeezy sends no event id, so the event is identified by the SHA-256 of its raw body.
    eventHash: { type: String, required: true, unique: true },
    kind: { type: String, enum: ["paid", "refunded", "subscription"], required: true },
    // The provider's id of the order or subscription the event is about.
    subjectId: { type: String, required: true },
    // Set when the event is claimed, before it is applied: a payment event that arrives after the
    // refund of the same order looks for it.
    fullRefund: { type: Boolean, default: false },
    status: { type: String, enum: ["processing", "processed", "failed"], required: true },
    // When the delivery that is working on this event took it.
    claimedAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// "Was this order refunded?"
webhookEventSchema.index({ subjectId: 1, fullRefund: 1 });
webhookEventSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: WEBHOOK_EVENT_RETENTION_DAYS * 24 * 60 * 60 },
);

export const WebhookEvent = model("WebhookEvent", webhookEventSchema);
