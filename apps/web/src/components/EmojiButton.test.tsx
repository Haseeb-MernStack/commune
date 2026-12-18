import { useRef, useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import EmojiButton from "./EmojiButton";

function Harness({ max = 100, initial = "" }: { max?: number; initial?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initial);
  return (
    <>
      <textarea
        ref={ref}
        aria-label="Text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <EmojiButton textareaRef={ref} value={value} max={max} onChange={setValue} />
    </>
  );
}

const open = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Add an emoji" }));
  await screen.findByRole("grid", { name: "Emoji" });
  return user;
};

beforeEach(() => localStorage.clear());

describe("emoji picker", () => {
  it("is closed until the button is pressed, and loads its emoji then", async () => {
    render(<Harness />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await open();
    expect(screen.getByRole("dialog", { name: "Emoji picker" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "grinning face" })).toBeInTheDocument();
  });

  it("filters by name and keyword", async () => {
    render(<Harness />);
    const user = await open();
    await user.type(screen.getByRole("searchbox", { name: "Search emoji" }), "heart");
    expect(screen.getByRole("button", { name: "red heart" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "grinning face" })).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Search emoji" }));
    await user.type(screen.getByRole("searchbox", { name: "Search emoji" }), "zzzzzz");
    expect(screen.getByText("No emoji match that.")).toBeInTheDocument();
  });

  it("inserts at the caret in the middle of the text and puts the caret after it", async () => {
    render(<Harness initial="hello world" />);
    const text = screen.getByLabelText("Text") as HTMLTextAreaElement;
    text.focus();
    text.setSelectionRange(5, 5);
    const user = await open();
    await user.click(screen.getByRole("button", { name: "grinning face" }));
    expect(text.value).toBe("hello😀 world");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(text).toHaveFocus();
    expect(text.selectionStart).toBe(7);
  });

  it("remembers recent emoji and lists them first next time", async () => {
    const { unmount } = render(<Harness />);
    const user = await open();
    await user.type(screen.getByRole("searchbox", { name: "Search emoji" }), "red heart");
    await user.click(screen.getByRole("button", { name: "red heart" }));
    unmount();
    render(<Harness />);
    await open();
    expect(screen.getByRole("tab", { name: "Recent" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("button", { name: "red heart" }).length).toBeGreaterThan(0);
  });

  it("refuses an emoji that would go over the length limit", async () => {
    render(<Harness max={3} initial="abc" />);
    const user = await open();
    await user.click(screen.getByRole("button", { name: "grinning face" }));
    expect((screen.getByLabelText("Text") as HTMLTextAreaElement).value).toBe("abc");
    expect(screen.getByRole("status")).toHaveTextContent("No room for that emoji.");
  });

  it("closes with Escape and gives focus back to the button", async () => {
    render(<Harness />);
    const user = await open();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add an emoji" })).toHaveFocus();
  });

  it("moves through the grid with the arrow keys", async () => {
    render(<Harness />);
    const user = await open();
    await user.keyboard("{ArrowDown}");
    const first = screen
      .getAllByRole("button", { name: /./ })
      .find((b) => b.className === "emoji-cell");
    expect(first).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(first).not.toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(first).toHaveFocus();
  });
});
