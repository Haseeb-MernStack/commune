import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorBoundary, { RELOAD_COOLDOWN_MS, RELOAD_KEY } from "./ErrorBoundary";
import { reportError } from "../lib/report";

vi.mock("../lib/report", () => ({
  reportError: vi.fn(),
}));

function ThrowError({ error }: { error: Error }): null {
  throw error;
}

function createMockStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe("ErrorBoundary", () => {
  let mockStorage: Storage;
  let reloadMock: ReturnType<typeof vi.fn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    mockStorage = createMockStorage();
    reloadMock = vi.fn();
    vi.stubGlobal("sessionStorage", mockStorage);
    vi.stubGlobal("location", { ...window.location, reload: reloadMock, assign: vi.fn() });
    vi.mocked(reportError).mockReset();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reloads silently once on a stale chunk error", () => {
    const chunkError = new Error(
      "Failed to fetch dynamically imported module: /assets/PostPage.js",
    );
    render(
      <ErrorBoundary>
        <ThrowError error={chunkError} />
      </ErrorBoundary>,
    );

    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(mockStorage.getItem(RELOAD_KEY)).toBe(String(Date.now()));
    expect(reportError).not.toHaveBeenCalled();
  });

  it("stops after one reload when the page keeps failing", () => {
    const chunkError = new Error(
      "Failed to fetch dynamically imported module: /assets/PostPage.js",
    );
    const first = render(
      <ErrorBoundary>
        <ThrowError error={chunkError} />
      </ErrorBoundary>,
    );
    first.unmount();

    vi.advanceTimersByTime(1000);

    render(
      <ErrorBoundary>
        <ThrowError error={chunkError} />
      </ErrorBoundary>,
    );

    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith("react", chunkError);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("reloads silently again after a second deployment later in the same tab session", () => {
    const firstChunkError = new Error(
      "Failed to fetch dynamically imported module: /assets/PostPage-v1.js",
    );
    const first = render(
      <ErrorBoundary>
        <ThrowError error={firstChunkError} />
      </ErrorBoundary>,
    );
    first.unmount();
    expect(reloadMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(RELOAD_COOLDOWN_MS);

    const secondChunkError = new Error("Importing a module script failed.");
    const second = render(
      <ErrorBoundary>
        <ThrowError error={secondChunkError} />
      </ErrorBoundary>,
    );
    second.unmount();

    expect(reloadMock).toHaveBeenCalledTimes(2);
    expect(mockStorage.getItem(RELOAD_KEY)).toBe(String(Date.now()));
    expect(reportError).not.toHaveBeenCalled();

    // And if that second deployment also keeps failing immediately, it still stops after one reload.
    vi.advanceTimersByTime(1000);
    render(
      <ErrorBoundary>
        <ThrowError error={secondChunkError} />
      </ErrorBoundary>,
    );

    expect(reloadMock).toHaveBeenCalledTimes(2);
    expect(reportError).toHaveBeenCalledWith("react", secondChunkError);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("does not reload for non-chunk errors", () => {
    const error = new Error("Unexpected render crash");
    render(
      <ErrorBoundary>
        <ThrowError error={error} />
      </ErrorBoundary>,
    );

    expect(reloadMock).not.toHaveBeenCalled();
    expect(mockStorage.getItem(RELOAD_KEY)).toBeNull();
    expect(reportError).toHaveBeenCalledWith("react", error);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("falls back to the error screen when sessionStorage is blocked", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    });
    const chunkError = new Error("error loading dynamically imported module");
    render(
      <ErrorBoundary>
        <ThrowError error={chunkError} />
      </ErrorBoundary>,
    );

    expect(reloadMock).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledWith("react", chunkError);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });
});
