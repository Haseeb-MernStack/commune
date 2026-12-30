import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../config/logger.js";
import { startServer } from "../server.js";
import {
  BACKGROUND_SHUTDOWN_TIMEOUT_MS,
  runInBackground,
  waitForBackgroundTasks,
} from "../utils/background.js";

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const addedSignalListeners: Array<{
  signal: NodeJS.Signals;
  listener: NodeJS.SignalsListener;
}> = [];

async function startForShutdownTest(disconnect: () => Promise<void>): Promise<() => void> {
  const before = {
    SIGTERM: new Set(process.listeners("SIGTERM")),
    SIGINT: new Set(process.listeners("SIGINT")),
  };
  await startServer({
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect,
    registerProcessHandlers: vi.fn(),
    listenApp: () => ({ close: (cb: () => void) => cb() }) as unknown as Server,
  });
  let sigtermListener: NodeJS.SignalsListener | undefined;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    for (const listener of process.listeners(signal)) {
      if (!before[signal].has(listener)) {
        addedSignalListeners.push({ signal, listener: listener as NodeJS.SignalsListener });
        if (signal === "SIGTERM") sigtermListener = listener as NodeJS.SignalsListener;
      }
    }
  }
  if (!sigtermListener) throw new Error("startServer did not register a SIGTERM handler");
  return () => sigtermListener("SIGTERM");
}

afterEach(() => {
  for (const { signal, listener } of addedSignalListeners.splice(0)) {
    process.off(signal, listener);
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("waitForBackgroundTasks", () => {
  it("returns without waiting or warning when no tasks are running", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    await waitForBackgroundTasks();
    expect(warn).not.toHaveBeenCalled();
  });

  it("waits for a slow task to settle before the limit", async () => {
    vi.useFakeTimers();
    const gate = deferred();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    runInBackground(() => gate.promise, "slow task");
    let drained = false;
    const drain = waitForBackgroundTasks().then(() => {
      drained = true;
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(drained).toBe(false);

    gate.resolve();
    await drain;
    expect(drained).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("stops waiting at the limit and logs how many tasks remain", async () => {
    vi.useFakeTimers();
    const gate = deferred();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    runInBackground(() => gate.promise, "stuck task");

    const drain = waitForBackgroundTasks();
    await vi.advanceTimersByTimeAsync(BACKGROUND_SHUTDOWN_TIMEOUT_MS);
    await drain;

    expect(warn).toHaveBeenCalledWith(
      { remaining: 1 },
      "Background tasks still running after shutdown timeout",
    );

    gate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await waitForBackgroundTasks(100);
  });
});

describe("server shutdown", () => {
  it("lets a task started just before SIGTERM finish before disconnecting and exiting", async () => {
    const gate = deferred();
    const events: string[] = [];
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      events.push(`exit:${code}`);
    }) as never);
    const disconnect = vi.fn(async () => {
      events.push("disconnect");
    });
    const trigger = await startForShutdownTest(disconnect);

    runInBackground(async () => {
      await gate.promise;
      events.push("task done");
    }, "late task");
    trigger();

    // The close callback is waiting for the task, so nothing after it has run yet.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(disconnect).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    gate.resolve();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(events).toEqual(["task done", "disconnect", "exit:0"]);
  });

  it("does not let a stuck task block shutdown past the limit", async () => {
    vi.useFakeTimers();
    const gate = deferred();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const trigger = await startForShutdownTest(disconnect);

    runInBackground(() => gate.promise, "stuck task");
    trigger();
    await vi.advanceTimersByTimeAsync(BACKGROUND_SHUTDOWN_TIMEOUT_MS);
    await Promise.resolve();

    expect(warn).toHaveBeenCalledWith(
      { remaining: 1 },
      "Background tasks still running after shutdown timeout",
    );
    expect(disconnect).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);

    gate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await waitForBackgroundTasks(100);
  });
});
