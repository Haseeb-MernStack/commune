import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AccentSettings from "./AccentSettings";
import { ACCENT_OPTIONS, ACCENT_STORAGE_KEY } from "../lib/accent";

afterEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.accent;
});

describe("AccentSettings", () => {
  it("offers every accent by name in one radio group, with Midnight selected first", () => {
    render(<AccentSettings />);
    const group = screen.getByRole("radiogroup", { name: "Accent colour" });
    expect(group).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(ACCENT_OPTIONS.length);
    expect(screen.getByRole("radio", { name: "Midnight" })).toBeChecked();
  });

  it("applies and saves a choice straight away", async () => {
    render(<AccentSettings />);
    await userEvent.click(screen.getByRole("radio", { name: "Ocean" }));

    expect(screen.getByRole("radio", { name: "Ocean" })).toBeChecked();
    expect(document.documentElement.dataset.accent).toBe("ocean");
    expect(window.localStorage.getItem(ACCENT_STORAGE_KEY)).toBe("ocean");
  });

  it("starts from the saved choice", () => {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, "rose");
    render(<AccentSettings />);
    expect(screen.getByRole("radio", { name: "Rose" })).toBeChecked();
  });
});
