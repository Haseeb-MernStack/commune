import { Schema, model } from "mongoose";
import { CONTACT_MESSAGE_RETENTION_DAYS } from "@commune/shared";

const contactMessageSchema = new Schema({
  name: { type: String, required: true, maxlength: 60 },
  email: { type: String, required: true, maxlength: 120 },
  message: { type: String, required: true, maxlength: 2000 },
  createdAt: { type: Date, default: Date.now },
});

// Old messages hold a name and an email address, so MongoDB removes them automatically.
contactMessageSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: CONTACT_MESSAGE_RETENTION_DAYS * 24 * 60 * 60 },
);

export const ContactMessage = model("ContactMessage", contactMessageSchema);
