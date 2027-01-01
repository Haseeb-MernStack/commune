import type { MessageDTO } from "@commune/shared";
import { describe, expect, it } from "vitest";
import type { ThreadPage } from "../hooks/useMessages";
import { redactMessage } from "./realtime";

const msg = (id: string): MessageDTO => ({
  id,
  conversationId: "c1",
  senderId: "other",
  text: id,
  createdAt: "2026-01-01T00:00:01.000Z",
});

describe("redactMessage", () => {
  it("redacts only the deleted message and keeps its position and cursor", () => {
    const page: ThreadPage = { items: [msg("m1"), msg("m2")], nextCursor: "older" };
    const next = redactMessage(page, "m1", "2026-01-02T00:00:00.000Z");
    expect(next.items.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(next.items[0]).toMatchObject({ text: "", deletedAt: "2026-01-02T00:00:00.000Z" });
    expect(next.nextCursor).toBe("older");
    expect(page.items).toHaveLength(2);
  });

  it("changes nothing when the message is not loaded", () => {
    const page: ThreadPage = { items: [msg("m1")], nextCursor: null };
    expect(redactMessage(page, "missing", "2026-01-02T00:00:00.000Z").items).toEqual(page.items);
  });
});
