import { describe, expect, it } from "vitest";
import { NO_FILTERS, activeFilterCount, filterParams } from "./searchFilters";

describe("filterParams", () => {
  it("sends nothing when no filter is on", () => {
    expect(filterParams(NO_FILTERS)).toEqual({
      since: undefined,
      hasImage: undefined,
      following: undefined,
    });
  });

  it("sends only the filters that are on, as words", () => {
    expect(filterParams({ since: "week", hasImage: true, following: false })).toEqual({
      since: "week",
      hasImage: "true",
      following: undefined,
    });
  });
});

describe("activeFilterCount", () => {
  it("counts each filter that is on", () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(activeFilterCount({ since: "day", hasImage: true, following: true })).toBe(3);
  });
});
