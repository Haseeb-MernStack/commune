import { afterEach, describe, expect, it, vi } from "vitest";
import { whenIdle } from "./idle";

const original = {
  ric: Object.getOwnPropertyDescriptor(window, "requestIdleCallback"),
  cic: Object.getOwnPropertyDescriptor(window, "cancelIdleCallback"),
};
const restore = (name: "requestIdleCallback" | "cancelIdleCallback", d?: PropertyDescriptor) => {
  if (d) Object.defineProperty(window, name, d);
  else Reflect.deleteProperty(window, name);
};

afterEach(() => {
  vi.restoreAllMocks();
  restore("requestIdleCallback", original.ric);
  restore("cancelIdleCallback", original.cic);
});

/** Makes the browser look like Safari, which has no requestIdleCallback. */
function withoutIdleCallback() {
  Object.defineProperty(window, "requestIdleCallback", {
    value: undefined,
    configurable: true,
    writable: true,
  });
}

describe("whenIdle with requestIdleCallback", () => {
  it("runs the task when the browser is idle, passing the timeout", () => {
    const ric = vi.fn((cb: () => void) => {
      cb();
      return 7;
    });
    window.requestIdleCallback = ric as unknown as typeof window.requestIdleCallback;
    const task = vi.fn();

    whenIdle(task, { timeout: 3000 });

    expect(ric).toHaveBeenCalledWith(expect.any(Function), { timeout: 3000 });
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("does not run the task before the browser is idle, and cancels it on request", () => {
    let queued: (() => void) | null = null;
    const cancel = vi.fn();
    window.requestIdleCallback = ((cb: () => void) => {
      queued = cb;
      return 42;
    }) as unknown as typeof window.requestIdleCallback;
    window.cancelIdleCallback = cancel;
    const task = vi.fn();

    const stop = whenIdle(task);
    expect(task).not.toHaveBeenCalled();
    stop();

    expect(cancel).toHaveBeenCalledWith(42);
    expect(queued).not.toBeNull();
  });

  it("uses a 2 second timeout by default", () => {
    const ric = vi.fn(() => 1);
    window.requestIdleCallback = ric as unknown as typeof window.requestIdleCallback;
    whenIdle(() => undefined);
    expect(ric).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
  });
});

describe("whenIdle without requestIdleCallback", () => {
  it("falls back to a timer, 200 ms by default", () => {
    withoutIdleCallback();
    const set = vi.spyOn(window, "setTimeout").mockReturnValue(11 as never);
    const task = vi.fn();

    whenIdle(task);

    expect(set).toHaveBeenCalledWith(task, 200);
    expect(task).not.toHaveBeenCalled();
  });

  it("honours the fallback delay and can be cancelled", () => {
    withoutIdleCallback();
    const set = vi.spyOn(window, "setTimeout").mockReturnValue(12 as never);
    const clear = vi.spyOn(window, "clearTimeout").mockImplementation(() => undefined);
    const task = vi.fn();

    const stop = whenIdle(task, { fallbackDelay: 1000 });
    expect(set).toHaveBeenCalledWith(task, 1000);
    stop();

    expect(clear).toHaveBeenCalledWith(12);
  });
});
