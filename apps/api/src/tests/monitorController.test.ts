import { describe, expect, it } from "vitest";
import { toDTO } from "../controllers/monitorController.js";

function makeError(source: string) {
  return {
    _id: "507f1f77bcf86cd799439011",
    source,
    message: "boom",
    route: "/test",
    status: null,
    requestId: null,
    stack: "",
    count: 1,
    firstSeen: new Date("2026-01-01T00:00:00.000Z"),
    lastSeen: new Date("2026-01-01T00:00:00.000Z"),
    resolved: false,
  };
}

describe("toDTO source mapping", () => {
  it("maps web source to web", () => {
    expect(toDTO(makeError("web")).source).toBe("web");
  });

  it("maps api source to api", () => {
    expect(toDTO(makeError("api")).source).toBe("api");
  });

  it("maps csp source to csp", () => {
    expect(toDTO(makeError("csp")).source).toBe("csp");
  });
});
