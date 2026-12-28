import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import ShortcutsDialog from "./ShortcutsDialog";

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open shortcuts
      </button>
      <ShortcutsDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

describe("ShortcutsDialog (#1195)", () => {
  it("does not mount the dialog in the DOM while closed and restores focus on close", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();

    const opener = screen.getByRole("button", { name: "Open shortcuts" });
    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(dialog).toBeInTheDocument();

    fireEvent(dialog, new Event("cancel"));
    expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
