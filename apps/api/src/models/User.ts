import { Schema, model } from "mongoose";

const userSchema = new Schema(
  {
    username: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 24,
    },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    bio: { type: String, default: "", maxlength: 160 },
    avatarUrl: { type: String, default: null, index: true, sparse: true },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    banned: { type: Boolean, default: false },
    // Google account id ("sub"). Unset for password-only accounts, so the unique index is sparse.
    googleId: { type: String, unique: true, sparse: true },
    // Commune Plus access runs until this moment. Set by the payment webhook and checked
    // against the clock, so access ends on time even if a cancellation webhook is missed.
    plusUntil: { type: Date, default: null },
    emailVerified: { type: Boolean, default: false },
    // The one post this person keeps at the top of their profile. Only ever one of their own.
    pinnedPost: { type: Schema.Types.ObjectId, ref: "Post", default: null },
    // Which push notifications this person wants (they can still be turned off per device).
    // Other people cannot open this person's followers and following lists.
    hideConnections: { type: Boolean, default: false },
    // Kept in step with the follows and posts themselves (services/profileCounts.ts), so a profile
    // view reads a field instead of counting rows. `npm run migrate` recounts them from the data.
    followerCount: { type: Number, default: 0, min: 0 },
    followingCount: { type: Number, default: 0, min: 0 },
    postCount: { type: Number, default: 0, min: 0 },
    pushMessages: { type: Boolean, default: true },
    pushSocial: { type: Boolean, default: true },
    // Brute-force protection: consecutive wrong passwords, and the end of a temporary lock.
    failedLogins: { type: Number, default: 0, select: false },
    lockUntil: { type: Date, default: null, select: false },
    // Goes up in the same write as a new password. A session made under an older number is refused,
    // even when its row was not deleted yet or was stored a moment later.
    sessionVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// Usernames are stored lowercase. The case-insensitive collation stays as a safety net, so an
// account that has not been migrated yet ("Sam") can never be duplicated by "sam".
userSchema.index({ username: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });
// Only suspended accounts are indexed, keeping banned-author lookups a small index-only scan.
userSchema.index({ banned: 1 }, { partialFilterExpression: { banned: true } });

export const User = model("User", userSchema);
