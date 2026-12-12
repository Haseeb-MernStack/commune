import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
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

describe("SearchBox with a query that is too short (#700)", () => {
  it("explains the minimum instead of doing nothing, and does not navigate", async () => {
    const user = userEvent.setup();
    renderAtSearch();

    await user.type(searchBox(), "a{Enter}");

    expect(screen.getByRole("status")).toHaveTextContent("Type at least 2 characters");
    expect(screen.getByTestId("location")).toHaveTextContent("/feed");
  });

  it("clears the hint when the text changes", async () => {
    const user = userEvent.setup();
    renderAtSearch();

    await user.type(searchBox(), "a{Enter}");
    await user.type(searchBox(), "b");

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("searches with two characters and shows no hint", async () => {
    const user = userEvent.setup();
    renderAtSearch();

    await user.type(searchBox(), "ab{Enter}");

    expect(screen.getByTestId("location")).toHaveTextContent("/search?q=ab");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});

const searchBox = () => screen.getByRole("combobox", { name: "Search people and posts" });

function renderAtSearch() {
  render(
    <MemoryRouter initialEntries={["/feed"]}>
      <SearchBox />
      <Location />
    </MemoryRouter>,
  );
}

function Location() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}
