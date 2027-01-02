import type { MessageDTO } from "@commune/shared";
import { describe, expect, it } from "vitest";
import { PENDING_PREFIX, mergeMessages } from "./useMessages";

const msg = (id: string, createdAt: string, text = id): MessageDTO => ({
  id,
  conversationId: "c1",
  senderId: "u1",
  text,
  createdAt,
});

describe("mergeMessages", () => {
  const cases: {
    name: string;
    existing: MessageDTO[];
    incoming: MessageDTO[];
    expectedIds: string[];
  }[] = [
    {
      name: "returns existing when incoming is empty",
      existing: [msg("m1", "2026-01-01T00:00:01.000Z")],
      incoming: [],
      expectedIds: ["m1"],
    },
    {
      name: "appends newer incoming messages in order",
      existing: [msg("m1", "2026-01-01T00:00:01.000Z")],
      incoming: [msg("m2", "2026-01-01T00:00:02.000Z"), msg("m3", "2026-01-01T00:00:03.000Z")],
      expectedIds: ["m1", "m2", "m3"],
    },
    {
      name: "deduplicates overlapping messages by id",
      existing: [msg("m1", "2026-01-01T00:00:01.000Z"), msg("m2", "2026-01-01T00:00:02.000Z")],
      incoming: [msg("m2", "2026-01-01T00:00:02.000Z"), msg("m3", "2026-01-01T00:00:03.000Z")],
      expectedIds: ["m1", "m2", "m3"],
    },
    {
      name: "orders out-of-order incoming messages by createdAt then id",
      existing: [msg("m1", "2026-01-01T00:00:01.000Z")],
      incoming: [
        msg("m4", "2026-01-01T00:00:03.000Z"),
        msg("m3", "2026-01-01T00:00:02.000Z"),
        msg("m2", "2026-01-01T00:00:02.000Z"),
      ],
      expectedIds: ["m1", "m2", "m3", "m4"],
    },
    {
      name: "keeps pending optimistic messages after saved messages",
      existing: [
        msg("m1", "2026-01-01T00:00:01.000Z"),
        msg(`${PENDING_PREFIX}1`, "2026-01-01T00:00:04.000Z"),
      ],
      incoming: [msg("m2", "2026-01-01T00:00:02.000Z")],
      expectedIds: ["m1", "m2", `${PENDING_PREFIX}1`],
    },
  ];

  it.each(cases)("$name", ({ existing, incoming, expectedIds }) => {
    const merged = mergeMessages(existing, incoming);
    expect(merged.map((m) => m.id)).toEqual(expectedIds);
    // Idempotent: merging the same incoming batch a second time yields the same result.
    expect(mergeMessages(merged, incoming)).toEqual(merged);
  });

  it("replaces a cached live message with an incoming tombstone", () => {
    const tombstone = {
      ...msg("m1", "2026-01-01T00:00:01.000Z"),
      text: "",
      deletedAt: "2026-01-02T00:00:00.000Z",
    };

    expect(mergeMessages([msg("m1", tombstone.createdAt)], [tombstone])).toEqual([tombstone]);
  });

  it("keeps an existing tombstone when a stale live message arrives", () => {
    const tombstone = {
      ...msg("m1", "2026-01-01T00:00:01.000Z"),
      text: "",
      deletedAt: "2026-01-02T00:00:00.000Z",
    };

    expect(mergeMessages([tombstone], [msg("m1", tombstone.createdAt)])).toEqual([tombstone]);
  });
});
