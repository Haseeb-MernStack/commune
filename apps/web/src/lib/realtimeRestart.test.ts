import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sockets: Socket[] = [];
vi.mock("socket.io-client", async (original) => {
  const real = await original<typeof import("socket.io-client")>();
  return {
    ...real,
    io: (url: string, options: object) => {
      const s = real.io(url, { ...options, autoConnect: false, forceNew: true });
      sockets.push(s);
      return s;
    },
  };
});

beforeEach(() => {
  vi.stubEnv("VITE_REALTIME_URL", "http://realtime.test");
  vi.resetModules();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("waits as long as a restarting service says, once", async () => {
  vi.useFakeTimers(); // before the manager is made: it keeps the timers it finds then
  const { startRealtime, stopRealtime } = await import("./realtime");
  const noop = () => undefined;
  startRealtime({
    onMessage: noop,
    onDeleted: noop,
    onRead: noop,
    onNotification: noop,
    onResync: noop,
  });
  await vi.waitFor(() => expect(sockets).toHaveLength(1));
  const s = sockets[0]!;
  // reconnect() is what the manager calls when the connection drops; its types keep it private.
  const manager = s.io as unknown as {
    reconnect: () => void;
    open: (done?: (err?: Error) => void) => unknown;
  };
  // Fails each attempt at once, as while the service is down.
  const attempts: number[] = [];
  const start = Date.now();
  vi.spyOn(manager, "open").mockImplementation((done) => {
    attempts.push(Date.now() - start);
    done?.(new Error("down"));
    return manager;
  });

  s.listeners("server:restart").forEach((listener) => listener({ delayMs: 8000 }));
  manager.reconnect();
  await vi.advanceTimersByTimeAsync(20_000);

  expect(attempts[0]).toBeGreaterThanOrEqual(4000);
  expect(attempts[0]).toBeLessThanOrEqual(12_000);
  // The next one follows the normal backoff: 2 seconds, give or take half.
  expect(attempts[1]! - attempts[0]!).toBeLessThanOrEqual(3000);
  stopRealtime();
});
