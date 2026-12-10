import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOCK_INTERVAL_MS } from "../lib/clock";
import RelativeTime, { exactTime } from "./RelativeTime";

const START = new Date("2026-12-09T10:00:00Z");

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  setVisibility("visible");
});

afterEach(() => {
  vi.useRealTimers();
});

const minutesAgo = (m: number) => new Date(START.getTime() - m * 60_000).toISOString();

describe("RelativeTime (#565)", () => {
  it("renders a <time> with the machine value and the exact time on hover", () => {
    const value = minutesAgo(5);
    render(<RelativeTime value={value} />);
    const time = screen.getByText("5m");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", value);
    expect(time).toHaveAttribute("title", exactTime(value));
  });

  it("keeps the text up to date without a reload", () => {
    render(<RelativeTime value={minutesAgo(1)} suffix=" ago" />);
    expect(screen.getByText("1m ago")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2 * 60_000));
    expect(screen.getByText("3m ago")).toBeInTheDocument();
  });

  it("runs one timer for the whole page, and none when nothing shows a time", () => {
    const { unmount } = render(
      <>
        <RelativeTime value={minutesAgo(1)} />
        <RelativeTime value={minutesAgo(2)} />
        <RelativeTime value={minutesAgo(3)} />
      </>,
    );
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops while the tab is hidden and catches up when it is shown again", () => {
    render(<RelativeTime value={minutesAgo(1)} />);
    act(() => setVisibility("hidden"));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.setSystemTime(START.getTime() + 10 * 60_000));
    expect(screen.getByText("1m")).toBeInTheDocument();
    act(() => setVisibility("visible"));
    expect(screen.getByText("11m")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);
    act(() => vi.advanceTimersByTime(CLOCK_INTERVAL_MS * 4));
    expect(screen.getByText("12m")).toBeInTheDocument();
  });

  it("gives no exact time for a value that is not a date", () => {
    expect(exactTime("not a date")).toBeUndefined();
  });
});
