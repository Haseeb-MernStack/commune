import { Schema, model } from "mongoose";

/**
 * One row per reported slow interaction (a sample of page views sends at most one each). Rows
 * expire after seven days, so the collection stays small. Nothing here identifies a person.
 */
const slowInteractionSchema = new Schema({
  route: { type: String, required: true, maxlength: 100 },
  target: { type: String, default: "", maxlength: 80 },
  duration: { type: Number, required: true },
  scripts: {
    type: [
      new Schema(
        {
          source: { type: String, maxlength: 200 },
          function: { type: String, default: "", maxlength: 100 },
          duration: { type: Number },
        },
        { _id: false },
      ),
    ],
    default: [],
  },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 7 },
});
slowInteractionSchema.index({ createdAt: -1, duration: -1 });

export const SlowInteraction = model("SlowInteraction", slowInteractionSchema);
