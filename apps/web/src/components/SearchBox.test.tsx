import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import SearchBox from "./SearchBox";

vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));

function renderSearchBox() {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<SearchBox />} />
        <Route path="/search" element={<p>Search results</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByRole("combobox", { name: "Search people and posts" });
}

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

describe("SearchBox short searches (#700)", () => {
  it("shows a hint and stays on the page for one character", async () => {
    const user = userEvent.setup();
    const box = renderSearchBox();

    await user.type(box, "a{Enter}");

    expect(screen.getByRole("status")).toHaveTextContent("Type at least 2 characters");
    expect(screen.queryByText("Search results")).not.toBeInTheDocument();
  });

  it("clears the hint as soon as the text changes", async () => {
    const user = userEvent.setup();
    const box = renderSearchBox();

    await user.type(box, "a{Enter}");
    expect(screen.getByRole("status")).toBeInTheDocument();

    await user.type(box, "b");

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("navigates to the results for two characters", async () => {
    const user = userEvent.setup();
    const box = renderSearchBox();

    await user.type(box, "ab{Enter}");

    expect(await screen.findByText("Search results")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
