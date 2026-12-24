import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAutosize } from "./useAutosize";

// jsdom has no layout, so scrollHeight and friends are always 0 unless mocked.
const textarea = (scrollHeight: number) => {
  const el = document.createElement("textarea");
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(el, "offsetHeight", { configurable: true, get: () => 52 });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 50 });
  return el;
};

afterEach(() => vi.unstubAllGlobals());

describe("useAutosize", () => {
  it("sets the height from scrollHeight plus the border", () => {
    const ref = { current: textarea(120) };
    renderHook(() => useAutosize(ref, "hello"));
    expect(ref.current.style.height).toBe("122px");
  });

  it("shrinks again when the text is deleted", () => {
    const el = textarea(120);
    const ref = { current: el };
    const { rerender } = renderHook(({ value }) => useAutosize(ref, value), {
      initialProps: { value: "lots of text" },
    });
    expect(el.style.height).toBe("122px");
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 40 });
    rerender({ value: "" });
    expect(el.style.height).toBe("42px");
  });

  it("stays out of the way where field-sizing is supported", () => {
    vi.stubGlobal("CSS", { supports: () => true });
    const ref = { current: textarea(120) };
    renderHook(() => useAutosize(ref, "hello"));
    expect(ref.current.style.height).toBe("");
  });

  it("measures again when the width changes", () => {
    let notify = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          notify = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    const el = textarea(120);
    let width = 300;
    Object.defineProperty(el, "clientWidth", { configurable: true, get: () => width });
    const ref = { current: el };
    renderHook(() => useAutosize(ref, "hello"));
    expect(el.style.height).toBe("122px");
    // Narrower box, text rewraps onto more lines.
    width = 150;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 200 });
    notify();
    expect(el.style.height).toBe("202px");
  });

  it("measures again when an extra dep changes, even with the same text", () => {
    const el = textarea(120);
    const ref = { current: el };
    const { rerender } = renderHook(({ id }) => useAutosize(ref, "same", [id]), {
      initialProps: { id: "a" },
    });
    expect(el.style.height).toBe("122px");
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 80 });
    rerender({ id: "b" });
    expect(el.style.height).toBe("82px");
  });

  it("does nothing without an element", () => {
    const ref = { current: null };
    expect(() => renderHook(() => useAutosize(ref, "hello"))).not.toThrow();
  });
});
