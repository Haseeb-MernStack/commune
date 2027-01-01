import { Schema, model } from "mongoose";

const messageSchema = new Schema({
  conversation: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
  sender: { type: Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, required: true, maxlength: 1000 },
  createdAt: { type: Date, default: Date.now },
  deletedAt: { type: Date },
});

// Paging by id walks this index by _id, which is unique and increases over time (no ties).
messageSchema.index({ conversation: 1, _id: -1 });
// Still needed by the legacy timestamp cursor (older open tabs). Mongoose does not drop indexes
// removed from the schema, so keep this one until a migration drops it after the compat path goes.
messageSchema.index({ conversation: 1, createdAt: -1 });

export const Message = model("Message", messageSchema);
