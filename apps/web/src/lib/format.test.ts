import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatCount,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatExactCount,
} from "./format";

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

describe("formatDateTime", () => {
  const iso = "2026-12-02T14:05:09Z";
  afterEach(() => vi.restoreAllMocks());

  it("gives the same text as toLocaleString", () => {
    expect(formatDateTime(iso)).toBe(new Date(iso).toLocaleString());
    const options: Intl.DateTimeFormatOptions = {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
    };
    expect(formatDateTime(iso, "en-GB", options)).toBe(
      new Date(iso).toLocaleString("en-GB", options),
    );
    expect(formatDateTime(Date.parse(iso), "de")).toBe(new Date(iso).toLocaleString("de"));
  });

  it("adds the date and time when the options name no field, as toLocaleString does", () => {
    const cases: Intl.DateTimeFormatOptions[] = [
      {},
      { timeZone: "UTC" },
      { timeZone: "Asia/Tokyo", hour12: false },
      { hour: "numeric" },
      { weekday: "long" },
      { timeStyle: "short" },
    ];
    for (const options of cases) {
      expect(formatDateTime(iso, "en-GB", options)).toBe(
        new Date(iso).toLocaleString("en-GB", options),
      );
    }
  });

  it("uses what an options object says when it is called, even after it was changed", () => {
    const options: Intl.DateTimeFormatOptions = { year: "numeric", timeZone: "UTC" };
    expect(formatDateTime(iso, "en", options)).toBe("2026");
    options.month = "long";
    expect(formatDateTime(iso, "en", options)).toBe("December 2026");
  });

  it("says Invalid Date for a value that is not a date, as toLocaleString does", () => {
    expect(formatDateTime("not a date")).toBe("Invalid Date");
    expect(formatDateTime("")).toBe("Invalid Date");
  });

  it("builds one formatter per locale and options, not one per call", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    for (let i = 0; i < 50; i++) formatDateTime(Date.UTC(2026, 0, 1, 0, i), "fr");
    formatDate(iso, "full", "fr");
    formatDate(iso, "full", "fr");
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe("formatDate", () => {
  const iso = "2026-12-02T14:05:09Z";

  it("gives the same text as toLocaleDateString", () => {
    expect(formatDate(iso)).toBe(
      new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" }),
    );
    expect(formatDate(iso, "long")).toBe(
      new Date(iso).toLocaleDateString(undefined, { dateStyle: "long" }),
    );
    expect(formatDate(iso, { month: "long", year: "numeric" }, "en")).toBe("December 2026");
  });

  it("adds the date when the options name no date field, as toLocaleDateString does", () => {
    const cases: Intl.DateTimeFormatOptions[] = [
      {},
      { timeZone: "UTC" },
      { hour: "numeric" },
      { month: "short" },
    ];
    for (const options of cases) {
      expect(formatDate(iso, options, "en-GB")).toBe(
        new Date(iso).toLocaleDateString("en-GB", options),
      );
    }
  });

  it("says Invalid Date for a value that is not a date", () => {
    expect(formatDate("2026-13-45")).toBe("Invalid Date");
  });
});

describe("formatCurrency", () => {
  it("formats cents in the given currency", () => {
    expect(formatCurrency(499)).toBe("$4.99");
    expect(formatCurrency(120_000, "EUR")).toBe("€1,200.00");
  });
});
