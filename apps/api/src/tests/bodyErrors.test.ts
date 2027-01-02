import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import * as errorTracker from "../services/errorTracker.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const auth = { Authorization: `Bearer ${signAccessToken("507f1f77bcf86cd799439011")}` };
const form = "multipart/form-data; boundary=x";
const filePart =
  '--x\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nabc';

let recorded: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  recorded = vi.spyOn(errorTracker, "recordError").mockResolvedValue(undefined as never);
});

afterEach(() => vi.restoreAllMocks());

interface Case {
  name: string;
  path?: string;
  headers: Record<string, string>;
  body: string | Buffer;
  status: number;
  code: string;
}

const refused: Case[] = [
  {
    name: "plain text",
    headers: { "Content-Type": "text/plain" },
    body: '{"name":"A"}',
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "a URL-encoded form",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "name=A",
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "a multipart form outside the upload route",
    headers: { "Content-Type": form },
    body: `${filePart}\r\n--x--\r\n`,
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "a body without a type",
    headers: {},
    body: '{"name":"A"}',
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "an unknown charset",
    headers: { "Content-Type": "application/json; charset=foo" },
    body: "{}",
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "an unknown Content-Encoding",
    headers: { "Content-Type": "application/json", "Content-Encoding": "foo" },
    body: "{}",
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "a broken gzip body",
    headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
    body: gzipSync("{}").subarray(0, 8),
    status: 400,
    code: "BAD_REQUEST",
  },
  {
    name: "a body over 32 KB",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "a".repeat(33 * 1024) }),
    status: 413,
    code: "PAYLOAD_TOO_LARGE",
  },
  {
    name: "a body that is not valid JSON",
    headers: { "Content-Type": "application/json" },
    body: "{not json",
    status: 400,
    code: "INVALID_JSON",
  },
  {
    name: "plain text to the upload route",
    path: "/api/uploads",
    headers: { ...auth, "Content-Type": "text/plain" },
    body: "abc",
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
  },
  {
    name: "an upload without a boundary",
    path: "/api/uploads",
    headers: { ...auth, "Content-Type": "multipart/form-data" },
    body: filePart,
    status: 400,
    code: "BAD_REQUEST",
  },
  {
    name: "an upload that ends in the middle of a file",
    path: "/api/uploads",
    headers: { ...auth, "Content-Type": form },
    body: filePart,
    status: 400,
    code: "BAD_REQUEST",
  },
];

/**
 * Sends a request with exactly these headers and this body. With `cutOff`, more is announced than
 * is sent and the connection is closed.
 */
async function send(
  { path = "/api/contact", headers, body }: Pick<Case, "path" | "headers" | "body">,
  cutOff = false,
) {
  const server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const length = Buffer.byteLength(body) + (cutOff ? 100 : 0);
  try {
    return await new Promise<{ status?: number; body: Record<string, unknown> }>(
      (resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port,
            path,
            method: "POST",
            headers: { ...headers, "Content-Length": length },
            agent: false,
          },
          (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (chunk: string) => (text += chunk));
            res.on("end", () =>
              resolve({ status: res.statusCode, body: text ? JSON.parse(text) : {} }),
            );
          },
        );
        if (!cutOff) {
          req.on("error", reject);
          req.end(body);
          return;
        }
        req.on("error", () => undefined);
        server.once("request", (_req, res: http.ServerResponse) => {
          const end = res.end.bind(res);
          // The client is gone, so the answer is read where the app writes it.
          res.end = ((text: string) => {
            resolve({ status: res.statusCode, body: JSON.parse(String(text)) });
            return end();
          }) as typeof res.end;
          setTimeout(() => req.destroy(), 50);
        });
        req.write(body);
      },
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("request bodies that cannot be read (#1446, #1338)", () => {
  beforeEach(() => {
    mockUser({ role: "user", banned: false });
  });

  it.each(refused)("answers $name with $status $code", async ({ status, code, ...sent }) => {
    const res = await send(sent);

    expect(res.status).toBe(status);
    expect(res.body).toEqual({
      error: expect.any(String),
      code,
      requestId: expect.any(String),
    });
    expect(recorded).not.toHaveBeenCalled();
  });

  it.each([
    { name: "JSON", headers: { "Content-Type": "application/json" }, body: '{"name":' },
    {
      name: "an upload",
      path: "/api/uploads",
      headers: { ...auth, "Content-Type": form },
      body: filePart,
    },
  ])("does not report $name that the client cuts off as an error", async (sent) => {
    const res = await send(sent, true);

    expect(res).toMatchObject({ status: 400, body: { code: "BAD_REQUEST" } });
    expect(recorded).not.toHaveBeenCalled();
  });
});

describe("request bodies that are read as before", () => {
  it.each(["application/json", "application/json; charset=utf-8", "Application/JSON"])(
    "reads %s",
    async (type) => {
      const res = await send({ headers: { "Content-Type": type }, body: "{}" });
      expect(res.body).toMatchObject({ code: "VALIDATION_FAILED" });
    },
  );

  it("needs no type when there is no body", async () => {
    const none = await request(app).post("/api/auth/logout");
    const empty = await send({ path: "/api/auth/logout", headers: {}, body: "" });
    const emptyText = await send({
      path: "/api/auth/logout",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: "",
    });
    const chunked = await request(app).post("/api/auth/logout").set("Transfer-Encoding", "chunked");

    for (const res of [none, empty, emptyText, chunked]) expect(res.status).toBe(204);
  });
});
