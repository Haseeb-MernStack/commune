import { describe, expect, it } from "vitest";
import { formatCount, formatExactCount } from "./format";

describe("formatCount", () => {
  it("keeps counts under 1000 exact", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1)).toBe("1");
    expect(formatCount(999)).toBe("999");
  });

  it("shortens thousands", () => {
    expect(formatCount(1000)).toBe("1K");
    expect(formatCount(1534)).toBe("1.5K");
    expect(formatCount(12_345)).toBe("12.3K");
  });

  it("shortens millions", () => {
    expect(formatCount(2_100_000)).toBe("2.1M");
  });
});

describe("formatExactCount", () => {
  it("returns the full number with thousands separators", () => {
    expect(formatExactCount(0)).toBe("0");
    expect(formatExactCount(999)).toBe("999");
    expect(formatExactCount(1534)).toBe("1,534");
    expect(formatExactCount(2_100_000)).toBe("2,100,000");
  });
});
