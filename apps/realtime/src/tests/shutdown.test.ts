import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as connect } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRealtimeServer } from "../server.js";
import { closeInGroups, reconnectDelay } from "../shutdown.js";

describe("closeInGroups", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  async function run(count: number) {
    const start = Date.now();
    const closedAt: number[] = [];
    const done = closeInGroups(
      Array.from({ length: count }, (_, i) => i),
      () => closedAt.push(Date.now() - start),
    );
    await vi.runAllTimersAsync();
    await done;
    return closedAt;
  }

  it("closes a few connections at once", async () => {
    expect(await run(0)).toEqual([]);
    expect(await run(10)).toEqual(Array(10).fill(0));
  });

  it.each([11, 300, 301, 5000])("spreads %i connections, within 3 seconds", async (count) => {
    const closedAt = await run(count);
    expect(closedAt).toHaveLength(count);
    expect(Math.max(...closedAt)).toBeGreaterThan(0);
    expect(Math.max(...closedAt)).toBeLessThanOrEqual(3000);
    const first = closedAt.filter((t) => t === 0).length;
    expect(first).toBeLessThanOrEqual(Math.max(10, Math.ceil(count / 30)));
  });
});

describe("reconnectDelay", () => {
  it("spreads the clients over 1 to 10 seconds", () => {
    const delays = Array.from({ length: 1000 }, reconnectDelay);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(1000);
    expect(Math.max(...delays)).toBeLessThanOrEqual(10_000);
    const perSecond = new Map<number, number>();
    for (const d of delays) {
      const second = Math.floor(d / 1000);
      perSecond.set(second, (perSecond.get(second) ?? 0) + 1);
    }
    expect(Math.max(...perSecond.values())).toBeLessThan(250);
  });
});

describe("a stopping service", () => {
  const jwtSecret = "j".repeat(40);

  it.each(["websocket", "polling"])("tells a %s client when to come back", async (transport) => {
    const server = createRealtimeServer({
      port: 0,
      clientOrigin: "http://localhost:5173",
      jwtSecret,
      internalSecret: "s".repeat(40),
      apiUrl: "http://api.test",
      maxConnectionsPerUser: 20,
    });
    await new Promise<void>((resolve) => server.httpServer.listen(0, "127.0.0.1", resolve));
    const { port } = server.httpServer.address() as AddressInfo;
    const token = jwt.sign({ sub: "a".repeat(24) }, jwtSecret, { expiresIn: "15m" });
    const open = () =>
      connect(`http://127.0.0.1:${port}`, {
        auth: { token },
        transports: [transport],
        reconnection: false,
        forceNew: true,
      });
    // More than one group, so the service is still up when the first ones are closed.
    const clients = Array.from({ length: 12 }, open);
    await Promise.all(clients.map((c) => new Promise<void>((r) => c.once("connect", r))));

    const notices: { delayMs: number }[] = [];
    clients.forEach((c) => c.on("server:restart", (e) => notices.push(e)));
    const ends = clients.map((c) => new Promise<string>((r) => c.once("disconnect", r)));
    const closed = server.close();
    const late = open();
    const refused = new Promise<Error>((r) => late.once("connect_error", r));

    // "io server disconnect" would make the browser renew its token and reconnect at once.
    expect(await Promise.all(ends)).not.toContain("io server disconnect");
    expect(notices).toHaveLength(12);
    for (const { delayMs } of notices) expect(delayMs).toBeGreaterThanOrEqual(1000);
    expect(await refused).toBeInstanceOf(Error);
    expect(late.connected).toBe(false);
    await closed;
  });
});
