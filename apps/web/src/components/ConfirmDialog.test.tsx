import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import ConfirmDialog from "./ConfirmDialog";
import { confirm } from "../lib/confirm";

function renderWithOpener() {
  const opener = document.createElement("button");
  opener.textContent = "Open menu";
  document.body.append(opener);
  opener.focus();
  render(<ConfirmDialog />);
  return opener;
}

const block = {
  title: "Block @sam?",
  body: "They won't be able to see your posts or message you.",
  confirmLabel: "Block",
  danger: true,
};

describe("ConfirmDialog", () => {
  it("opens with the title and body, announced as the dialog's name and description", async () => {
    const opener = renderWithOpener();
    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = confirm(block);
    });

    const dialog = await screen.findByRole("dialog", { name: "Block @sam?" });
    expect(dialog).toHaveAccessibleDescription(block.body);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(answer).resolves.toBe(false);
    opener.remove();
  });

  it("puts the focus on Cancel for a dangerous action, and Confirm resolves true", async () => {
    const opener = renderWithOpener();
    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = confirm(block);
    });

    expect(await screen.findByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Block" }));

    await expect(answer).resolves.toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("cancels with Escape and gives the focus back to the opener", async () => {
    const opener = renderWithOpener();
    let answer: Promise<boolean> = Promise.resolve(true);
    act(() => {
      answer = confirm({ ...block, danger: false });
    });

    expect(await screen.findByRole("button", { name: "Block" })).toHaveFocus();
    const dialog = screen.getByRole("dialog");
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });

    await expect(answer).resolves.toBe(false);
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("returns the checkbox choice only when confirmed", async () => {
    const opener = renderWithOpener();
    let answer: Promise<{ confirmed: boolean; checked: boolean }> = Promise.resolve({
      confirmed: false,
      checked: false,
    });
    act(() => {
      answer = confirm({
        title: "Suspend @sam?",
        body: "They will be logged out and unable to post.",
        confirmLabel: "Suspend",
        danger: true,
        checkbox: { label: "Also delete all of their posts" },
      });
    });

    await userEvent.click(await screen.findByRole("checkbox", { name: /delete all/ }));
    await userEvent.click(screen.getByRole("button", { name: "Suspend" }));

    await expect(answer).resolves.toEqual({ confirmed: true, checked: true });
    opener.remove();
  });

  it("shows two requests one after the other, never both at once", async () => {
    const opener = renderWithOpener();
    let first: Promise<boolean> = Promise.resolve(false);
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = confirm({ ...block, title: "First?" });
      second = confirm({ ...block, title: "Second?" });
    });

    expect(await screen.findAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "First?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Block" }));
    await expect(first).resolves.toBe(true);

    expect(await screen.findByRole("dialog", { name: "Second?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(second).resolves.toBe(false);
    opener.remove();
  });
});
