import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SAMPLE_RATE,
  REPORT_THRESHOLD_MS,
  attributeScripts,
  describeTarget,
  isSampled,
  routePattern,
  scriptSource,
  watch,
} from "./vitals";

describe("isSampled", () => {
  it("uses 5 percent by default and 0 turns it off", () => {
    expect(DEFAULT_SAMPLE_RATE).toBe(0.05);
    expect(isSampled(undefined, () => 0.04)).toBe(true);
    expect(isSampled(undefined, () => 0.06)).toBe(false);
    expect(isSampled("0", () => 0)).toBe(false);
    expect(isSampled("1", () => 0.99)).toBe(true);
    expect(isSampled("0.5", () => 0.4)).toBe(true);
    expect(isSampled("oops", () => 0)).toBe(false);
    expect(isSampled("-1", () => 0)).toBe(false);
  });
});

describe("routePattern", () => {
  it.each([
    ["/", "/"],
    ["/posts/64a1b2c3d4e5f60718293a4b", "/posts/:id"],
    ["/u/sam", "/u/:username"],
    ["/u/sam/followers", "/u/:username/followers"],
    ["/u/sam/following", "/u/:username/following"],
    ["/c/rust/members", "/c/:slug/members"],
    ["/c/rust", "/c/:slug"],
    ["/messages/abc123", "/messages/:id"],
    ["/explore", "/explore"],
    ["/search?q=secret", "/search"],
  ])("%s becomes %s", (path, expected) => {
    expect(routePattern(path)).toBe(expected);
  });
});

describe("describeTarget", () => {
  it("is the tag, plus one fixed data attribute, and never the text", () => {
    const button = document.createElement("button");
    button.textContent = "Send my secret message";
    expect(describeTarget(button)).toBe("button");

    button.setAttribute("data-testid", "like");
    expect(describeTarget(button)).toBe('button[data-testid="like"]');

    const other = document.createElement("div");
    other.setAttribute("data-user", "sam");
    expect(describeTarget(other)).toBe("div");
  });

  it("drops characters the API would refuse and handles a missing node", () => {
    const el = document.createElement("a");
    el.setAttribute("data-action", 'x<y>"z"');
    expect(describeTarget(el)).toBe('a[data-action="xyz"]');
    expect(describeTarget(null)).toBe("");
    expect(describeTarget(document.createTextNode("hi"))).toBe("");
  });
});

describe("scriptSource", () => {
  it("keeps the address and removes the query string and fragment", () => {
    expect(scriptSource("https://x.test/assets/a.js?token=1#frag")).toBe(
      "https://x.test/assets/a.js",
    );
    expect(scriptSource("")).toBe("");
    expect(scriptSource(undefined)).toBe("");
  });
});

describe("attributeScripts", () => {
  it("takes the slowest scripts of the frames that overlap the interaction", () => {
    const frames = [
      {
        startTime: 0,
        duration: 50,
        scripts: [{ sourceURL: "https://x.test/old.js", duration: 40 }],
      },
      {
        startTime: 1000,
        duration: 300,
        scripts: [
          { sourceURL: "https://x.test/a.js?v=1", sourceFunctionName: "onClick", duration: 210.4 },
          { sourceURL: "https://x.test/b.js", sourceFunctionName: "render", duration: 60 },
          { sourceURL: "", duration: 500 },
          { sourceURL: "https://x.test/c.js", duration: 10 },
          { sourceURL: "https://x.test/d.js", duration: 5 },
        ],
      },
    ];
    expect(attributeScripts(frames, 1100, 1400)).toEqual([
      { source: "https://x.test/a.js", function: "onClick", duration: 210 },
      { source: "https://x.test/b.js", function: "render", duration: 60 },
      { source: "https://x.test/c.js", function: "", duration: 10 },
    ]);
  });
});

/** A stand-in PerformanceObserver that lets the test push entries by type. */
function fakeObservers() {
  const callbacks = new Map<string, (list: { getEntries: () => unknown[] }) => void>();
  class FakeObserver {
    static supportedEntryTypes = ["event", "long-animation-frame"];
    private cb: (list: { getEntries: () => unknown[] }) => void;
    constructor(cb: (list: { getEntries: () => unknown[] }) => void) {
      this.cb = cb;
    }
    observe(init: { type: string }) {
      callbacks.set(init.type, this.cb);
    }
    disconnect() {}
  }
  vi.stubGlobal("PerformanceObserver", FakeObserver);
  return (type: string, entries: unknown[]) => callbacks.get(type)!({ getEntries: () => entries });
}

describe("watch", () => {
  let push: ReturnType<typeof fakeObservers>;
  const send = vi.fn();
  let stop = () => {};

  beforeEach(() => {
    send.mockReset();
    push = fakeObservers();
    window.history.pushState({}, "", "/posts/64a1b2c3d4e5f60718293a4b?secret=1");
    stop = watch(send);
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
  });

  const button = () => {
    const el = document.createElement("button");
    el.setAttribute("data-testid", "like");
    el.textContent = "private words";
    return el;
  };

  it("reports the slowest interaction once when the page is hidden, with the scripts", () => {
    push("long-animation-frame", [
      {
        startTime: 990,
        duration: 320,
        scripts: [
          { sourceURL: "https://x.test/a.js?q=1", sourceFunctionName: "onClick", duration: 250 },
        ],
      },
    ]);
    push("event", [
      { startTime: 100, duration: 80, interactionId: 1, target: button() },
      { startTime: 1000, duration: 340, interactionId: 2, target: button() },
      { startTime: 2000, duration: 500, interactionId: 0, target: button() }, // not an interaction
    ]);

    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pagehide"));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      route: "/posts/:id",
      target: 'button[data-testid="like"]',
      duration: 340,
      scripts: [{ source: "https://x.test/a.js", function: "onClick", duration: 250 }],
    });
    expect(JSON.stringify(send.mock.calls[0])).not.toMatch(/private words|secret/);
  });

  it("sends nothing when every interaction was quick", () => {
    push("event", [
      { startTime: 100, duration: REPORT_THRESHOLD_MS - 1, interactionId: 1, target: button() },
    ]);
    window.dispatchEvent(new Event("pagehide"));
    expect(send).not.toHaveBeenCalled();
  });

  it("also reports when the tab is hidden", () => {
    push("event", [{ startTime: 100, duration: 260, interactionId: 1, target: button() }]);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].scripts).toEqual([]);
  });
});

describe("watch without support", () => {
  it("does nothing in a browser without these entry types", () => {
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        static supportedEntryTypes: string[] = [];
        observe() {
          throw new Error("unsupported");
        }
        disconnect() {}
      },
    );
    const send = vi.fn();
    const stop = watch(send);
    window.dispatchEvent(new Event("pagehide"));
    expect(send).not.toHaveBeenCalled();
    stop();
    vi.unstubAllGlobals();
  });
});
