import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import {
  createLimitedServer,
  MAX_BODY_FIELDS,
  MAX_HEADER_BYTES,
  MAX_QUERY_PARAMETERS,
  MAX_REQUESTS_PER_SOCKET,
  MAX_URL_LENGTH,
} from "../config/requestLimits.js";
import { SlowInteraction } from "../models/SlowInteraction.js";
import { startServer } from "../server.js";

const app = createApp();
const servers: http.Server[] = [];

/** Starts a server on a free port and returns the port. */
async function listen(server: http.Server): Promise<number> {
  servers.push(server);
  if (!server.listening) {
    server.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
  }
  return (server.address() as AddressInfo).port;
}

function get(port: number, path: string, headers: http.OutgoingHttpHeaders = {}) {
  return new Promise<{ status?: number; body: string; headers: http.IncomingHttpHeaders }>(
    (resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path, headers, agent: false }, (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
        })
        .on("error", reject);
    },
  );
}

const params = (count: number, name = (i: number) => `p${i}`) =>
  Array.from({ length: count }, (_, i) => `${name(i)}=1`).join("&");

const fields = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, 1]));

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  vi.restoreAllMocks();
});

describe("request limits (#1021)", () => {
  describe("URL length", () => {
    const url = (length: number) => "/api/health?q=".padEnd(length, "a");

    it("answers a URL at the limit and refuses one character more with 414", async () => {
      expect((await request(app).get(url(MAX_URL_LENGTH))).status).toBe(200);

      const res = await request(app).get(url(MAX_URL_LENGTH + 1));
      expect(res.status).toBe(414);
      expect(res.body).toEqual({
        error: "The address is too long",
        code: "URI_TOO_LONG",
        requestId: expect.any(String),
      });
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("applies outside /api too", async () => {
      const res = await request(app).get(`/uploads/${"a".repeat(MAX_URL_LENGTH)}`);
      expect(res.status).toBe(414);
    });

    it("leaves room for the longest search a person can make", async () => {
      // 50 characters of a script that needs nine bytes each in a URL, and the longest cursor.
      const query = new URLSearchParams({
        q: "あ".repeat(50),
        cursor: "a".repeat(200),
        hasImage: "false",
        following: "false",
        since: "month",
      });
      const res = await request(app).get(`/api/search/posts?${query}`);
      expect(res.status).toBe(401); // past the limits, stopped only by the sign-in check
    });
  });

  describe("query string", () => {
    it("accepts the most parameters allowed and refuses one more", async () => {
      const ok = await request(app).get(`/api/health?${params(MAX_QUERY_PARAMETERS)}`);
      expect(ok.status).toBe(200);

      const res = await request(app).get(`/api/health?${params(MAX_QUERY_PARAMETERS + 1)}`);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: "Too many query parameters", code: "BAD_REQUEST" });
    });

    it("counts a repeated name every time it appears", async () => {
      const res = await request(app).get(
        `/api/health?${params(MAX_QUERY_PARAMETERS + 1, () => "same")}`,
      );
      expect(res.status).toBe(400);
    });

    it.each(["a[b]=1", "a[]=1", "a[0]=1", "a[$ne]=1", "a%5Bb%5D%5Bc%5D=1", "a[b][c][d]=1"])(
      "refuses nested parameters (%s)",
      async (query) => {
        const res = await request(app).get(`/api/health?${query}`);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("Nested query parameters are not supported");
      },
    );

    it("allows brackets in a value", async () => {
      const res = await request(app).get("/api/health?q=a[b]&r=%5Bc%5D");
      expect(res.status).toBe(200);
    });

    it("still reads ordinary parameters", async () => {
      const res = await request(app).get("/api/news?topic=gossip");
      expect(res.body).toMatchObject({ code: "VALIDATION_FAILED", field: "topic" });
    });
  });

  describe("headers", () => {
    it("refuses oversized headers with 431 where the platform lets them through", async () => {
      // A server with a higher limit of its own, like a host that accepts more than Node does.
      const port = await listen(http.createServer({ maxHeaderSize: 64 * 1024 }, app));

      const ok = await get(port, "/api/health", { "x-fill": "a".repeat(MAX_HEADER_BYTES - 500) });
      expect(ok.status).toBe(200);

      const res = await get(port, "/api/health", { "x-fill": "a".repeat(MAX_HEADER_BYTES) });
      expect(res.status).toBe(431);
      expect(JSON.parse(res.body)).toMatchObject({
        error: "The request headers are too large",
        code: "HEADERS_TOO_LARGE",
      });
    });

    it("adds up many small headers", async () => {
      const port = await listen(http.createServer({ maxHeaderSize: 64 * 1024 }, app));
      const many = Object.fromEntries(
        Array.from({ length: 200 }, (_, i) => [`x-fill-${i}`, "a".repeat(100)]),
      );
      expect((await get(port, "/api/health", many)).status).toBe(431);
    });
  });

  describe("body fields", () => {
    const send = (body: object) => request(app).post("/api/contact").send(body);

    it("lets a body at the limit through to validation and refuses one field more", async () => {
      expect((await send(fields(MAX_BODY_FIELDS))).body.code).toBe("VALIDATION_FAILED");

      const res = await send(fields(MAX_BODY_FIELDS + 1));
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: "Too many fields", code: "BAD_REQUEST" });
    });

    it("counts nested objects and list items", async () => {
      const nested = await send({ a: { b: fields(MAX_BODY_FIELDS) } });
      expect(nested.body.error).toBe("Too many fields");

      const list = await send({ a: Array.from({ length: MAX_BODY_FIELDS }, () => 1) });
      expect(list.body.error).toBe("Too many fields");
    });

    it("copes with a body that is nothing but nesting", async () => {
      const depth = 5_000;
      const res = await request(app)
        .post("/api/contact")
        .set("Content-Type", "application/json")
        .send(`${"[".repeat(depth)}${"]".repeat(depth)}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Too many fields");
    });

    it("accepts the largest body the web app sends", async () => {
      const create = vi.spyOn(SlowInteraction, "insertMany").mockResolvedValue([] as never);
      const res = await request(app)
        .post("/api/vitals/slow-interactions")
        .send({
          route: "/posts/:id",
          target: "button",
          duration: 700,
          scripts: Array.from({ length: 5 }, () => ({
            source: "/assets/a.js",
            function: "onClick",
            duration: 100,
          })),
        });
      expect(res.status).toBe(204);
      expect(create).toHaveBeenCalledOnce();
    });
  });

  describe("long-lived server", () => {
    it("sets the header size and the requests per connection", async () => {
      const server = createLimitedServer(app);
      expect(server.maxRequestsPerSocket).toBe(MAX_REQUESTS_PER_SOCKET);
      const port = await listen(server);
      expect((await get(port, "/api/health")).status).toBe(200);
      const res = await get(port, "/api/health", { "x-fill": "a".repeat(MAX_HEADER_BYTES) });
      expect(res.status).toBe(431);
    });

    it("counts the address and the headers separately, as documented", async () => {
      const port = await listen(createLimitedServer(app));
      const path = `/api/health?a=${"b".repeat(MAX_URL_LENGTH - 14)}`;
      expect(path).toHaveLength(MAX_URL_LENGTH);
      const headers = { "x-fill": "a".repeat(MAX_HEADER_BYTES - 500) };
      expect((await get(port, path, headers)).status).toBe(200);
      expect((await get(port, `${path}b`, headers)).status).toBe(414);
    });

    it("is the server that startServer listens on", async () => {
      const before = {
        SIGTERM: process.listeners("SIGTERM"),
        SIGINT: process.listeners("SIGINT"),
      };
      const configuredPort = env.PORT;
      env.PORT = 0;
      try {
        const started = await startServer({
          connect: () => Promise.resolve(),
          disconnect: () => Promise.resolve(),
          registerProcessHandlers: () => undefined,
        });
        servers.push(started);
        expect(started.maxRequestsPerSocket).toBe(MAX_REQUESTS_PER_SOCKET);
      } finally {
        env.PORT = configuredPort;
        for (const signal of ["SIGTERM", "SIGINT"] as const) {
          for (const listener of process.listeners(signal)) {
            if (!before[signal].includes(listener)) process.off(signal, listener);
          }
        }
      }
    });
  });
});
