import { describe, expect, it } from "vitest";
import { SWIPE_DISTANCE, swipeDirection } from "./useSwipeTabs";

describe("swipeDirection", () => {
  it("is next for a left swipe and prev for a right swipe", () => {
    expect(swipeDirection(-120, 10, 200)).toBe("next");
    expect(swipeDirection(120, -10, 200)).toBe("prev");
  });

  it("ignores a short drag", () => {
    expect(swipeDirection(SWIPE_DISTANCE - 1, 0, 100)).toBeNull();
  });

  it("ignores a mostly vertical move", () => {
    expect(swipeDirection(-80, 70, 200)).toBeNull();
  });

  it("ignores a slow drag", () => {
    expect(swipeDirection(-200, 0, 2000)).toBeNull();
  });
});
