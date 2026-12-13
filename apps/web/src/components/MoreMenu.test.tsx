import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Outlet, RouterProvider, createMemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import MoreMenu, { type MoreItem } from "./MoreMenu";
import ShortcutsDialog from "./ShortcutsDialog";

const onSelect = vi.fn();
const items: MoreItem[] = [
  { key: "saved", label: "Saved", icon: "bookmark", to: "/saved" },
  { key: "shortcuts", label: "Keyboard shortcuts", icon: "help", onSelect },
  { key: "github", label: "Star on GitHub", icon: <span>gh</span>, href: "https://example.com" },
];

function show() {
  render(
    <MemoryRouter>
      <MoreMenu items={items}>
        <span>More</span>
      </MoreMenu>
    </MemoryRouter>,
  );
}

describe("More menu", () => {
  it("is closed until the button is pressed, then lists every item", async () => {
    show();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "More" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Saved",
      "Keyboard shortcuts",
      "ghStar on GitHub",
    ]);
    expect(screen.getByRole("menuitem", { name: "Saved" })).toHaveAttribute("href", "/saved");
  });

  it("opens other sites in a new tab safely", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const link = screen.getByRole("menuitem", { name: /Star on GitHub/ });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("runs an action and closes", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Keyboard shortcuts" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes with Escape and gives focus back to the button", async () => {
    show();
    const button = screen.getByRole("button", { name: "More" });
    await userEvent.click(button);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("moves between items with the arrow keys", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Saved" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Keyboard shortcuts" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: /Star on GitHub/ })).toHaveFocus();
  });

  it("closes when clicking outside", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("stays closed when a page is left and come back to by navigation", async () => {
    const router = createMemoryRouter(
      [
        {
          // A layout route, like the side column: the menu stays mounted across pages.
          element: (
            <>
              <MoreMenu items={items}>
                <span>More</span>
              </MoreMenu>
              <Outlet />
            </>
          ),
          children: [
            { path: "/", element: <p>Home</p> },
            { path: "/elsewhere", element: <p>Elsewhere</p> },
          ],
        },
      ],
      { initialEntries: ["/"] },
    );
    render(<RouterProvider router={router} />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await act(() => router.navigate("/elsewhere"));
    await act(() => router.navigate("/"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-expanded", "false");
  });

  it("returns focus to the More button after opening and closing the Keyboard shortcuts dialog", async () => {
    function Harness() {
      const [shortcutsOpen, setShortcutsOpen] = useState(false);
      const harnessItems: MoreItem[] = [
        { key: "saved", label: "Saved", icon: "bookmark", to: "/saved" },
        {
          key: "shortcuts",
          label: "Keyboard shortcuts",
          icon: "help",
          onSelect: () => setShortcutsOpen(true),
        },
      ];
      return (
        <MemoryRouter>
          <MoreMenu items={harnessItems}>
            <span>More</span>
          </MoreMenu>
          <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </MemoryRouter>
      );
    }

    render(<Harness />);
    const moreButton = screen.getByRole("button", { name: "More" });
    await userEvent.click(moreButton);
    await userEvent.click(screen.getByRole("menuitem", { name: "Keyboard shortcuts" }));

    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(dialog).toBeVisible();
    fireEvent(dialog, new Event("cancel"));
    expect(dialog).not.toBeVisible();
    expect(moreButton).toHaveFocus();
  });

  it("closes without returning focus to the More button when clicking a link row", async () => {
    show();
    const moreButton = screen.getByRole("button", { name: "More" });
    await userEvent.click(moreButton);
    await userEvent.click(screen.getByRole("menuitem", { name: "Saved" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(moreButton).not.toHaveFocus();
  });
});
