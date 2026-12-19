import { Schema, model } from "mongoose";

/**
 * A sign-up waiting for its email address to be confirmed. No User exists yet: the account is
 * created only when the link is opened, so a made-up or someone else's address never holds a
 * username or an email, and never becomes an account nobody can reach.
 */
const pendingSignupSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  username: { type: String, required: true },
  passwordHash: { type: String, required: true },
  // Only the SHA-256 hash of the link token, like refresh tokens.
  tokenHash: { type: String, required: true, index: true },
  // MongoDB removes the document automatically once expiresAt has passed.
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const PendingSignup = model("PendingSignup", pendingSignupSchema);
