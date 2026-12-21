import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useScrollAnchor } from "./useScrollAnchor";

/** A list of cards whose on-screen tops the test controls. */
function List({ ids, shifting }: { ids: string[]; shifting: boolean }) {
  useScrollAnchor(ids[0], shifting);
  return (
    <div>
      {ids.map((id) => (
        <article key={id} data-post-id={id} />
      ))}
    </div>
  );
}

let tops: Record<string, number>;

beforeEach(() => {
  tops = { a: 100, b: 400, c: 700 };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const top = tops[this.dataset.postId ?? ""] ?? 0;
    return { top, bottom: top + 250, height: 250 } as DOMRect;
  });
  window.scrollBy = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe("useScrollAnchor", () => {
  it("scrolls by how far the first visible post moved when a page is added above", () => {
    const { rerender } = render(<List ids={["a", "b", "c"]} shifting={false} />);
    rerender(<List ids={["a", "b", "c"]} shifting={true} />);
    // Twenty posts arrive above: "a" is pushed down 3000px.
    tops = { n1: 100, n2: 1500, a: 3100, b: 3400, c: 3700 };
    rerender(<List ids={["n1", "n2", "a", "b", "c"]} shifting={false} />);
    expect(window.scrollBy).toHaveBeenCalledWith(0, 3000);
  });

  it("scrolls the other way when the top page is dropped", () => {
    // "x" is already scrolled past, so "a" is the first post on screen.
    tops = { x: -500, a: 50, b: 300, c: 550 };
    const { rerender } = render(<List ids={["x", "a", "b", "c"]} shifting={false} />);
    rerender(<List ids={["x", "a", "b", "c"]} shifting={true} />);
    tops = { a: -2000, b: -1750, c: -1500 };
    rerender(<List ids={["a", "b", "c"]} shifting={false} />);
    // "a" was at 50 and is now at -2000, so the page moves back by the same distance.
    expect(window.scrollBy).toHaveBeenCalledWith(0, -2050);
  });

  it("does nothing when the browser already kept the post in place", () => {
    const { rerender } = render(<List ids={["a", "b"]} shifting={false} />);
    rerender(<List ids={["a", "b"]} shifting={true} />);
    rerender(<List ids={["n", "a", "b"]} shifting={false} />);
    expect(window.scrollBy).not.toHaveBeenCalled();
  });

  it("leaves a new post at the top alone when no page was loaded or dropped", () => {
    const { rerender } = render(<List ids={["a", "b", "c"]} shifting={false} />);
    tops = { n: 100, a: 350, b: 650, c: 950 };
    rerender(<List ids={["n", "a", "b", "c"]} shifting={false} />);
    expect(window.scrollBy).not.toHaveBeenCalled();
  });
});
