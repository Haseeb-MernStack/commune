import { describe, expect, it } from "vitest";
import { resolveRequestId, validRequestId } from "../utils/requestId.js";

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("validRequestId", () => {
  it("accepts letters, numbers and hyphens, and returns the same value", () => {
    expect(validRequestId("abc123")).toBe("abc123");
    expect(validRequestId("Req-ABC-123")).toBe("Req-ABC-123");
    expect(validRequestId("7")).toBe("7");
    expect(validRequestId("3f2504e0-4f89-41d3-9a0c-0305e82c3301")).toBe(
      "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    );
  });

  it("accepts a value of exactly 64 characters but not 65", () => {
    expect(validRequestId("a".repeat(64))).toBe("a".repeat(64));
    expect(validRequestId("a".repeat(65))).toBeUndefined();
  });

  it("rejects an empty string", () => {
    expect(validRequestId("")).toBeUndefined();
  });

  it("rejects spaces, underscores, dots and other unsafe characters", () => {
    for (const bad of [
      "has space",
      " leading",
      "trailing ",
      "under_score",
      "a.b",
      "a/b",
      "<script>alert(1)</script>",
      "id;drop",
      "first-id, second-id",
      "ünïcode",
      "emoji-😀",
    ]) {
      expect(validRequestId(bad), bad).toBeUndefined();
    }
  });

  it("rejects line breaks so a value cannot split a log line or a header", () => {
    expect(validRequestId("abc\n")).toBeUndefined();
    expect(validRequestId("abc\ndef")).toBeUndefined();
    expect(validRequestId("abc\r\nSet-Cookie-x")).toBeUndefined();
  });

  it("rejects values that are not strings", () => {
    for (const bad of [undefined, null, 123, true, {}, ["abc"], ["first-id", "second-id"]]) {
      expect(validRequestId(bad)).toBeUndefined();
    }
  });
});

describe("resolveRequestId", () => {
  it("keeps a valid header value as it is", () => {
    expect(resolveRequestId("client-req-42")).toBe("client-req-42");
    expect(resolveRequestId("a".repeat(64))).toBe("a".repeat(64));
  });

  it("generates a UUID v4 when the header is missing", () => {
    expect(resolveRequestId(undefined)).toMatch(UUID_V4_RE);
  });

  it("generates a UUID v4 when the header is unsafe, empty, too long or not a string", () => {
    for (const bad of ["", "bad id", "a.b", "a".repeat(65), ["first-id", "second-id"], 42, null]) {
      const id = resolveRequestId(bad);
      expect(id).toMatch(UUID_V4_RE);
      expect(id).not.toBe(bad);
    }
  });

  it("generates a different id each time", () => {
    const ids = new Set(Array.from({ length: 20 }, () => resolveRequestId(undefined)));
    expect(ids.size).toBe(20);
  });

  it("only returns ids that validRequestId accepts, so a generated id is safe to echo back", () => {
    expect(validRequestId(resolveRequestId(undefined))).toBeDefined();
    expect(validRequestId(resolveRequestId("not valid!"))).toBeDefined();
  });
});
