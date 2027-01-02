import { Schema, model } from "mongoose";

const refreshTokenSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  // Every token that descends from one sign-in shares a family, so a stolen token can be cut off
  // together with its descendants. Older documents have none; their own _id stands in.
  family: { type: Schema.Types.ObjectId, index: true },
  // The account's sessionVersion when this session was authorised. Older documents count as 0.
  sessionVersion: { type: Number, default: 0 },
  // Set when the token is swapped for a new one. Kept for a while so a replay can be noticed.
  usedAt: { type: Date, default: null },
  // MongoDB removes the document automatically once expiresAt has passed.
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const RefreshToken = model("RefreshToken", refreshTokenSchema);
