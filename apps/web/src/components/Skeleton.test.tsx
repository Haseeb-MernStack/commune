import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PostListSkeleton, PostSkeleton, ProfileSkeleton, SkText } from "./Skeleton";

describe("skeletons", () => {
  it("a text line takes the height of the real line", () => {
    const { container } = render(<SkText w={50} lineHeight="1.5rem" />);
    const bar = container.querySelector<HTMLElement>(".sk-text")!;
    expect(bar.style.getPropertyValue("--lh")).toBe("1.5rem");
    expect(bar.style.width).toBe("50px");
  });

  it("a post skeleton uses the same structure as a post", () => {
    const { container } = render(<PostSkeleton index={1} />);
    const card = container.firstElementChild!;
    expect(card.classList.contains("ig-post")).toBe(true);
    for (const part of [".ig-head", ".ig-bar", ".ig-stats"]) {
      expect(card.querySelector(part)).not.toBeNull();
    }
    // Every third skeleton stands for a post with a picture.
    expect(card.querySelector(".sk-image")).not.toBeNull();
    expect(render(<PostSkeleton index={0} />).container.querySelector(".sk-image")).toBeNull();
  });

  it("a list announces loading once", () => {
    render(<PostListSkeleton count={3} />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("the profile skeleton has the cover, the photo and three stats", () => {
    const { container } = render(<ProfileSkeleton />);
    expect(container.querySelector(".sk-cover")).not.toBeNull();
    expect(container.querySelectorAll(".sk-stat")).toHaveLength(3);
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});
