import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../config/logger.js";
import { runInBackground } from "../utils/background.js";

const VERCEL_REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as Record<symbol, unknown>)[VERCEL_REQUEST_CONTEXT];
});

describe("runInBackground", () => {
  it("returns immediately without waiting for a hanging task", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    let started = false;
    runInBackground(() => {
      started = true;
      return new Promise(() => {});
    }, "hanging task");
    expect(started).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("swallows a rejected task and logs it once", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    runInBackground(() => Promise.reject(new Error("boom")), "failing task");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      { err: "Error: boom", task: "failing task" },
      "Background task failed",
    );
  });

  it("swallows a synchronous throw and logs it once", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    runInBackground(() => {
      throw new Error("sync boom");
    }, "sync failing task");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      { err: "Error: sync boom", task: "sync failing task" },
      "Background task failed",
    );
  });

  it("registers the tracked promise with Vercel waitUntil when present", async () => {
    const waitUntil = vi.fn();
    (globalThis as Record<symbol, unknown>)[VERCEL_REQUEST_CONTEXT] = {
      get: () => ({ waitUntil }),
    };
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    runInBackground(() => Promise.reject(new Error("vercel boom")), "vercel task");

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const tracked = waitUntil.mock.calls[0]?.[0] as Promise<unknown>;
    await expect(tracked).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
