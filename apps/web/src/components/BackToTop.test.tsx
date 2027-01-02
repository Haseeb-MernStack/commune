import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BackToTop from "./BackToTop";

function setScrollY(value: number) {
  Object.defineProperty(window, "scrollY", { value, writable: true, configurable: true });
}

function mockMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue({ matches }),
  });
}

describe("BackToTop", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerHeight", {
      value: 500,
      writable: true,
      configurable: true,
    });
    setScrollY(0);
    mockMatchMedia(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is hidden at the top and appears after scrolling past the threshold", () => {
    render(<BackToTop />);

    expect(screen.queryByRole("button", { name: "Back to top" })).not.toBeInTheDocument();

    setScrollY(1001);
    fireEvent.scroll(window);

    expect(screen.getByRole("button", { name: "Back to top" })).toBeInTheDocument();
  });

  it("scrolls to top smoothly when clicked", async () => {
    setScrollY(1001);
    render(<BackToTop />);

    await userEvent.click(screen.getByRole("button", { name: "Back to top" }));

    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("uses auto scroll behavior when prefers-reduced-motion is enabled", async () => {
    mockMatchMedia(true);
    setScrollY(1001);
    render(<BackToTop />);

    await userEvent.click(screen.getByRole("button", { name: "Back to top" }));

    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
  });

  it("removes the scroll listener on unmount", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const { unmount } = render(<BackToTop />);
    const scrollCall = addSpy.mock.calls.find(([event]) => event === "scroll");
    expect(scrollCall).toBeDefined();

    unmount();

    expect(removeSpy).toHaveBeenCalledWith("scroll", scrollCall![1]);
  });
});
