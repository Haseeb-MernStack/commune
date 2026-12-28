import { Schema, model } from "mongoose";
import { BLOCK_KINDS } from "@commune/shared";

/** "blocker" mutes or blocks "blocked". One row per pair; changing the kind updates the row. */
const blockSchema = new Schema(
  {
    blocker: { type: Schema.Types.ObjectId, ref: "User", required: true },
    blocked: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: [...BLOCK_KINDS], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Also answers "Did this person block or mute me?" on follow, like and comment.
blockSchema.index({ blocker: 1, blocked: 1 }, { unique: true });
// "Did this person block me?" checks on message.
blockSchema.index({ blocked: 1, kind: 1 });

export const Block = model("Block", blockSchema);
