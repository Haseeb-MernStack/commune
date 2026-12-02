import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isPlusActive,
  plusUntilFor,
  RENEWAL_GRACE_MS,
  type SubscriptionSnapshot,
} from "../utils/plan.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2030-01-10T12:00:00Z");

const sub = (overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot => ({
  status: "active",
  cancelled: false,
  renewsAt: null,
  endsAt: null,
  ...overrides,
});

afterEach(() => {
  vi.useRealTimers();
});

describe("RENEWAL_GRACE_MS", () => {
  it("is exactly three days", () => {
    expect(RENEWAL_GRACE_MS).toBe(3 * DAY);
  });
});

describe("isPlusActive", () => {
  it("is false when there is no date", () => {
    expect(isPlusActive(null, NOW)).toBe(false);
    expect(isPlusActive(undefined, NOW)).toBe(false);
  });

  it("is false for a date in the past", () => {
    expect(isPlusActive(new Date(NOW - DAY), NOW)).toBe(false);
  });

  it("is true for a date in the future", () => {
    expect(isPlusActive(new Date(NOW + DAY), NOW)).toBe(true);
  });

  it("is true one millisecond before the date, and false at the exact moment and after", () => {
    const until = new Date(NOW);
    expect(isPlusActive(until, NOW - 1)).toBe(true);
    expect(isPlusActive(until, NOW)).toBe(false);
    expect(isPlusActive(until, NOW + 1)).toBe(false);
  });

  it("treats the epoch (time zero) as a real, expired date, not as 'no date'", () => {
    expect(isPlusActive(new Date(0), NOW)).toBe(false);
    expect(isPlusActive(new Date(0), -1)).toBe(true);
  });

  it("does not add the grace period itself: that is already part of the stored date", () => {
    // plusUntilFor() bakes the grace period into plusUntil, so a date that has passed is over.
    const renewsAt = new Date(NOW - DAY);
    const until = plusUntilFor(sub({ renewsAt }), NOW);
    expect(isPlusActive(renewsAt, NOW)).toBe(false);
    expect(isPlusActive(until, NOW)).toBe(true);
  });

  it("uses the real clock when no time is passed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(isPlusActive(new Date(NOW + 1))).toBe(true);
    expect(isPlusActive(new Date(NOW))).toBe(false);
    vi.setSystemTime(NOW + 1);
    expect(isPlusActive(new Date(NOW + 1))).toBe(false);
  });
});

describe("plusUntilFor", () => {
  describe("active and on_trial", () => {
    for (const status of ["active", "on_trial"]) {
      describe(status, () => {
        it("runs to the renewal date plus the grace period", () => {
          const renewsAt = new Date("2030-02-01T00:00:00Z");
          const until = plusUntilFor(sub({ status, renewsAt }), NOW);
          expect(until.getTime()).toBe(renewsAt.getTime() + RENEWAL_GRACE_MS);
        });

        it("still adds the grace period when the renewal date is already in the past", () => {
          const renewsAt = new Date(NOW - 2 * DAY);
          const until = plusUntilFor(sub({ status, renewsAt }), NOW);
          expect(until.getTime()).toBe(NOW + DAY);
          expect(isPlusActive(until, NOW)).toBe(true);
        });

        it("ends exactly three days after the renewal date", () => {
          const renewsAt = new Date(NOW - RENEWAL_GRACE_MS);
          const until = plusUntilFor(sub({ status, renewsAt }), NOW);
          expect(until.getTime()).toBe(NOW);
          expect(isPlusActive(until, NOW)).toBe(false);
          expect(isPlusActive(until, NOW - 1)).toBe(true);
        });

        it("gives 35 days from now when there is no renewal date", () => {
          expect(plusUntilFor(sub({ status }), NOW).getTime()).toBe(NOW + 35 * DAY);
        });

        it("a cancelled subscription runs to endsAt, without the grace period", () => {
          const endsAt = new Date("2030-01-20T00:00:00Z");
          const renewsAt = new Date("2030-02-01T00:00:00Z");
          expect(plusUntilFor(sub({ status, cancelled: true, endsAt, renewsAt }), NOW)).toEqual(
            endsAt,
          );
        });

        it("a cancelled subscription without endsAt falls back to renewsAt (no grace)", () => {
          const renewsAt = new Date("2030-02-01T00:00:00Z");
          expect(plusUntilFor(sub({ status, cancelled: true, renewsAt }), NOW)).toEqual(renewsAt);
        });

        it("a cancelled subscription with no dates at all has no access", () => {
          expect(plusUntilFor(sub({ status, cancelled: true }), NOW).getTime()).toBe(NOW);
        });
      });
    }
  });

  describe("past_due", () => {
    it("keeps access for the grace period after the failed renewal date", () => {
      const renewsAt = new Date(NOW - DAY);
      const until = plusUntilFor(sub({ status: "past_due", renewsAt }), NOW);
      expect(until.getTime()).toBe(renewsAt.getTime() + RENEWAL_GRACE_MS);
      expect(isPlusActive(until, NOW)).toBe(true);
    });

    it("loses access once the grace period is over", () => {
      const renewsAt = new Date(NOW - 4 * DAY);
      const until = plusUntilFor(sub({ status: "past_due", renewsAt }), NOW);
      expect(isPlusActive(until, NOW)).toBe(false);
    });

    it("has no access when there is no renewal date", () => {
      expect(plusUntilFor(sub({ status: "past_due" }), NOW).getTime()).toBe(NOW);
    });

    it("ignores endsAt and the cancelled flag", () => {
      const renewsAt = new Date(NOW + DAY);
      const endsAt = new Date(NOW + 10 * DAY);
      const until = plusUntilFor(
        sub({ status: "past_due", cancelled: true, renewsAt, endsAt }),
        NOW,
      );
      expect(until.getTime()).toBe(renewsAt.getTime() + RENEWAL_GRACE_MS);
    });
  });

  describe("cancelled status", () => {
    it("runs to endsAt", () => {
      const endsAt = new Date("2030-03-01T00:00:00Z");
      expect(plusUntilFor(sub({ status: "cancelled", endsAt }), NOW)).toEqual(endsAt);
    });

    it("returns an endsAt in the past as it is, so access is already over", () => {
      const endsAt = new Date(NOW - DAY);
      const until = plusUntilFor(sub({ status: "cancelled", endsAt }), NOW);
      expect(until).toEqual(endsAt);
      expect(isPlusActive(until, NOW)).toBe(false);
    });

    it("has no access without endsAt, even if renewsAt is set", () => {
      const renewsAt = new Date(NOW + 10 * DAY);
      expect(plusUntilFor(sub({ status: "cancelled", renewsAt }), NOW).getTime()).toBe(NOW);
    });
  });

  describe("no access", () => {
    for (const status of ["expired", "paused", "unpaid", "something_new", ""]) {
      it(`returns now for status "${status}" even with dates in the future`, () => {
        const future = new Date(NOW + 30 * DAY);
        const until = plusUntilFor(sub({ status, renewsAt: future, endsAt: future }), NOW);
        expect(until.getTime()).toBe(NOW);
        expect(isPlusActive(until, NOW)).toBe(false);
      });
    }

    it("treats statuses as case-sensitive (provider values are lowercase)", () => {
      expect(
        plusUntilFor(sub({ status: "Active", renewsAt: new Date(NOW + DAY) }), NOW).getTime(),
      ).toBe(NOW);
    });
  });

  it("returns a new Date each time and never changes the dates it was given", () => {
    const renewsAt = new Date(NOW + DAY);
    const before = renewsAt.getTime();
    const a = plusUntilFor(sub({ renewsAt }), NOW);
    const b = plusUntilFor(sub({ renewsAt }), NOW);
    expect(a).not.toBe(b);
    expect(a).not.toBe(renewsAt);
    expect(renewsAt.getTime()).toBe(before);
  });

  it("uses the real clock when no time is passed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(plusUntilFor(sub()).getTime()).toBe(NOW + 35 * DAY);
    expect(plusUntilFor(sub({ status: "expired" })).getTime()).toBe(NOW);
  });
});
