import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import SearchFilters from "./SearchFilters";

const props = () => ({
  since: "any" as const,
  media: "any" as const,
  from: "anyone" as const,
  onSince: vi.fn(),
  onMedia: vi.fn(),
  onFrom: vi.fn(),
  onClear: vi.fn(),
  status: "3 posts found.",
});

describe("SearchFilters", () => {
  it("offers every date range, with Any time first", () => {
    render(<SearchFilters {...props()} />);
    const options = screen.getAllByRole("option", { name: /time|Past/ }).map((o) => o.textContent);
    expect(options).toEqual(["Any time", "Past day", "Past week", "Past month", "Past year"]);
  });

  it("reports each change", async () => {
    const p = props();
    const user = userEvent.setup();
    render(<SearchFilters {...p} />);
    await user.selectOptions(screen.getByLabelText("Posted"), "week");
    await user.selectOptions(screen.getByLabelText("Media"), "image");
    await user.selectOptions(screen.getByLabelText("From"), "following");
    expect(p.onSince).toHaveBeenCalledWith("week");
    expect(p.onMedia).toHaveBeenCalledWith("image");
    expect(p.onFrom).toHaveBeenCalledWith("following");
  });

  it("shows Clear filters only when a filter is on", async () => {
    const p = props();
    const { rerender } = render(<SearchFilters {...p} />);
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    rerender(<SearchFilters {...p} media="image" />);
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(p.onClear).toHaveBeenCalled();
  });

  it("announces the result text without moving focus", () => {
    render(<SearchFilters {...props()} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("3 posts found.");
    expect(status).toHaveAttribute("aria-live", "polite");
  });
});
