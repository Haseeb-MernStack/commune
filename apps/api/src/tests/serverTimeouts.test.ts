import http from "node:http";
import { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import * as db from "../config/db.js";
import {
  applyServerTimeouts,
  SERVER_HEADERS_TIMEOUT_MS,
  SERVER_KEEP_ALIVE_TIMEOUT_MS,
  SERVER_REQUEST_TIMEOUT_MS,
  SERVER_TIMEOUTS,
} from "../config/serverTimeouts.js";
import { startServer } from "../server.js";

const createdServers: http.Server[] = [];

function createTestServer() {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
  });
  createdServers.push(server);
  return server;
}

afterEach(async () => {
  await Promise.all(
    createdServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          if (server.listening) {
            server.close(() => resolve());
          } else {
            resolve();
          }
        }),
    ),
  );
  vi.restoreAllMocks();
});

describe("long-lived API server HTTP timeouts", () => {
  it("exports timeouts above typical 60s load-balancer idle limits with headersTimeout <= requestTimeout", () => {
    expect(SERVER_KEEP_ALIVE_TIMEOUT_MS).toBe(65_000);
    expect(SERVER_HEADERS_TIMEOUT_MS).toBe(20_000);
    expect(SERVER_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(SERVER_TIMEOUTS).toEqual({
      keepAliveTimeout: 65_000,
      headersTimeout: 20_000,
      requestTimeout: 30_000,
    });
    expect(SERVER_HEADERS_TIMEOUT_MS).toBeLessThanOrEqual(SERVER_REQUEST_TIMEOUT_MS);
  });

  it("applies configured timeouts onto a Node HTTP server", () => {
    const server = createTestServer();
    // Baseline Node defaults are too short for 60s keep-alive balancers (5s) and long for request DoS (300s).
    expect(server.keepAliveTimeout).toBe(5_000);

    applyServerTimeouts(server);

    expect(server.keepAliveTimeout).toBe(65_000);
    expect(server.headersTimeout).toBe(20_000);
    expect(server.requestTimeout).toBe(30_000);
  });

  it("configures the HTTP server created by startServer in apps/api/src/server.ts", async () => {
    const initialSigterm = process.listeners("SIGTERM").slice();
    const initialSigint = process.listeners("SIGINT").slice();

    const server = await startServer({
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
      registerProcessHandlers: vi.fn(),
      listenApp: () => {
        const srv = createApp().listen(0, "127.0.0.1");
        createdServers.push(srv);
        return srv;
      },
    });
    if (!server.listening) {
      await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    }

    // Remove signal listeners registered by startServer so the test leaves process clean.
    for (const listener of process.listeners("SIGTERM")) {
      if (!initialSigterm.includes(listener)) process.off("SIGTERM", listener);
    }
    for (const listener of process.listeners("SIGINT")) {
      if (!initialSigint.includes(listener)) process.off("SIGINT", listener);
    }

    expect(server.keepAliveTimeout).toBe(65_000);
    expect(server.headersTimeout).toBe(20_000);
    expect(server.requestTimeout).toBe(30_000);
    expect(server.headersTimeout).toBeLessThanOrEqual(server.requestTimeout);
  });

  it("advertises Keep-Alive: timeout=65 on persistent connections instead of Node's default 5s", async () => {
    const server = applyServerTimeouts(createTestServer());
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    expect(address && typeof address === "object").toBe(true);
    const port = (address as { port: number }).port;

    const agent = new http.Agent({ keepAlive: true });
    try {
      const keepAliveHeader = await new Promise<string | string[] | undefined>(
        (resolve, reject) => {
          const req = http.get({ hostname: "127.0.0.1", port, agent }, (res) => {
            res.resume();
            res.on("end", () => resolve(res.headers["keep-alive"]));
          });
          req.on("error", reject);
        },
      );
      expect(keepAliveHeader).toBe("timeout=65");
    } finally {
      agent.destroy();
    }
  });

  it("leaves the Vercel serverless handler unchanged without listening on an HTTP server", async () => {
    const listenSpy = vi.spyOn(http.Server.prototype, "listen");
    const connectSpy = vi.spyOn(db, "connectDb").mockResolvedValue(undefined as never);
    const { default: vercelHandler } = await import("../vercelHandler.js");

    const socket = new Socket();
    const req = new http.IncomingMessage(socket);
    req.method = "GET";
    req.url = "/api/health";
    const res = new http.ServerResponse(req);
    let body = "";
    res.write = ((chunk: string | Uint8Array) => {
      body += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      return true;
    }) as typeof res.write;
    const ended = new Promise<void>((resolve) => {
      const origEnd = res.end.bind(res);
      res.end = ((chunk?: unknown, ...rest: unknown[]) => {
        if (chunk) {
          body +=
            typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8");
        }
        origEnd(chunk as never, ...(rest as []));
        resolve();
        return res;
      }) as typeof res.end;
    });

    await vercelHandler(req, res);
    await ended;
    socket.destroy();

    expect(connectSpy).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(200);
    expect(body).toContain("ok");
    expect(listenSpy).not.toHaveBeenCalled();
  });
});
