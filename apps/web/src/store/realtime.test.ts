import type { MessageDTO } from "@commune/shared";
import { describe, expect, it } from "vitest";
import type { ThreadPage } from "../hooks/useMessages";
import { removeMessage } from "./realtime";

const msg = (id: string): MessageDTO => ({
  id,
  conversationId: "c1",
  senderId: "other",
  text: id,
  createdAt: "2026-01-01T00:00:01.000Z",
});

describe("removeMessage", () => {
  it("removes only the deleted message and keeps the cursor", () => {
    const page: ThreadPage = { items: [msg("m1"), msg("m2")], nextCursor: "older" };
    const next = removeMessage(page, "m1");
    expect(next.items.map((m) => m.id)).toEqual(["m2"]);
    expect(next.nextCursor).toBe("older");
    expect(page.items).toHaveLength(2);
  });

  it("changes nothing when the message is not loaded", () => {
    const page: ThreadPage = { items: [msg("m1")], nextCursor: null };
    expect(removeMessage(page, "missing").items.map((m) => m.id)).toEqual(["m1"]);
  });
});
