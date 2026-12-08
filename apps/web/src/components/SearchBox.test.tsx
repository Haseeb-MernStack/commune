import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import SearchBox from "./SearchBox";

vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));

describe("SearchBox on phones (#623)", () => {
  it("shows a Search key and no browser suggestions over its own list", () => {
    render(
      <MemoryRouter>
        <SearchBox />
      </MemoryRouter>,
    );
    const box = screen.getByRole("combobox", { name: "Search people and posts" });
    expect(box).toHaveAttribute("enterkeyhint", "search");
    expect(box).toHaveAttribute("autocomplete", "off");
    expect(box).toHaveAttribute("autocapitalize", "none");
  });
});
