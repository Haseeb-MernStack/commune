import { describe, expect, it } from "vitest";
import { CONTACT_MESSAGE_RETENTION_DAYS } from "@commune/shared";
import { ContactMessage } from "../models/ContactMessage.js";

describe("contact message retention (#408)", () => {
  it("has one TTL index, on createdAt, for the documented period", () => {
    const ttl = ContactMessage.schema
      .indexes()
      .filter(([, options]) => options?.expireAfterSeconds !== undefined);

    expect(CONTACT_MESSAGE_RETENTION_DAYS).toBe(180);
    expect(ttl).toHaveLength(1);
    expect(ttl[0]?.[0]).toEqual({ createdAt: 1 });
    // MongoDB counts from the date in the index, in seconds: 180 full days, never less.
    expect(ttl[0]?.[1].expireAfterSeconds).toBe(180 * 24 * 60 * 60);
  });

  it("counts from the moment the message was stored", () => {
    const before = Date.now();
    const message = new ContactMessage({ name: "Sam", email: "sam@example.com", message: "Hello" });
    expect(message.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(message.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
  });
});
