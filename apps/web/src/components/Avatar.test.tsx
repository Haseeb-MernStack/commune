import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { hueIndexFor } from "../lib/hue";
import Avatar from "./Avatar";

describe("Avatar", () => {
  it("shows the photo, decorative, at the size it is shown", () => {
    const { container } = render(<Avatar username="sam" url="/uploads/a.jpg" size={40} />);
    const img = container.querySelector("img");
    expect(img).toHaveAttribute("alt", "");
    expect(img?.getAttribute("src")).toContain("/uploads/a.jpg?s=128");
  });

  it("shows the initial instead of a broken photo, and announces nothing", () => {
    const { container } = render(<Avatar username="sam" url="/uploads/a.jpg" />);
    fireEvent.error(container.querySelector("img") as HTMLImageElement);

    expect(container.querySelector("img")).toBeNull();
    const fallback = container.querySelector(".avatar-fallback");
    expect(fallback).toHaveTextContent("S");
    expect(fallback).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("tries a new photo after one failed", () => {
    const { container, rerender } = render(<Avatar username="sam" url="/uploads/a.jpg" />);
    fireEvent.error(container.querySelector("img") as HTMLImageElement);
    rerender(<Avatar username="sam" url="/uploads/b.jpg" />);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/uploads/b.jpg");
  });

  it("names a person without a photo", () => {
    render(<Avatar username="sam" />);
    expect(screen.getByRole("img", { name: "sam, no profile photo" })).toHaveTextContent("S");
  });

  it("puts the fallback colour on a hue class, not inline", () => {
    const { container } = render(<Avatar username="sam" />);
    const fallback = container.querySelector(".avatar-fallback") as HTMLElement;
    expect(fallback).toHaveClass(`avatar-hue-${hueIndexFor("sam")}`);
    expect(fallback.style.background).toBe("");
    expect(fallback.style.color).toBe("");
  });
});
