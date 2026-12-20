import { Schema, model } from "mongoose";
import { TOKEN_SCOPES } from "@commune/shared";

/**
 * A personal access token. Only a SHA-256 hash of the secret is stored, plus its first characters
 * for display, so a copy of the database cannot be used to call the API. The secret is shown to
 * its owner once, when it is created.
 */
const apiTokenSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true, maxlength: 60 },
    tokenHash: { type: String, required: true },
    prefix: { type: String, required: true },
    scopes: { type: [String], enum: TOKEN_SCOPES, required: true },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Every API call with a token looks it up by hash.
apiTokenSchema.index({ tokenHash: 1 }, { unique: true });
// The owner's list, and the "how many active tokens" count.
apiTokenSchema.index({ user: 1, _id: -1 });
// Expired tokens are removed a week after they stopped working.
apiTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export const ApiToken = model("ApiToken", apiTokenSchema);
