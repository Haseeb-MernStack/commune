import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import SearchBox from "./SearchBox";

vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));

function HistoryControls() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate("/search?q=dogs")}>
        Dogs
      </button>
      <button type="button" onClick={() => navigate("/search?q=cats&type=posts")}>
        Cats as posts
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        Forward
      </button>
    </>
  );
}

function show(entry = "/search?q=cats") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <SearchBox />
      <HistoryControls />
    </MemoryRouter>,
  );
  return screen.getByRole("combobox", { name: "Search people and posts" });
}

describe("SearchBox", () => {
  it("shows a Search key and no browser suggestions over its own list", () => {
    show();
    const box = screen.getByRole("combobox", { name: "Search people and posts" });
    expect(box).toHaveAttribute("enterkeyhint", "search");
    expect(box).toHaveAttribute("autocomplete", "off");
    expect(box).toHaveAttribute("autocapitalize", "none");
  });

  it("shows the q parameter of the visible results after Back and Forward", async () => {
    const box = show();
    expect(box).toHaveValue("cats");

    await userEvent.click(screen.getByRole("button", { name: "Dogs" }));
    expect(box).toHaveValue("dogs");

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(box).toHaveValue("cats");

    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect(box).toHaveValue("dogs");
  });

  it("does not interrupt typing while q stays the same", async () => {
    const box = show();
    await userEvent.clear(box);
    await userEvent.type(box, "birds");

    // A different parameter changes the URL but not the search text.
    await userEvent.click(screen.getByRole("button", { name: "Cats as posts" }));
    expect(box).toHaveValue("birds");
  });
});
