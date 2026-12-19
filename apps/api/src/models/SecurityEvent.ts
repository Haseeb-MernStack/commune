import { Schema, model } from "mongoose";
import { SECURITY_EVENT_TYPES } from "@commune/shared";

const securityEventSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  type: { type: String, enum: SECURITY_EVENT_TYPES, required: true },
  // Reduced before it is stored (see utils/clientInfo.ts): a /24 or /48 network, and
  // "Browser on System". No full address, no raw user agent, no tokens.
  ip: { type: String, default: null },
  device: { type: String, default: "Unknown device" },
  createdAt: { type: Date, default: Date.now },
});

securityEventSchema.index({ user: 1, _id: -1 });
// Events are removed automatically after 90 days.
securityEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const SecurityEvent = model("SecurityEvent", securityEventSchema);
