import { Writable } from "node:stream";
import express from "express";
import pino from "pino";
import { pinoHttp, startTime } from "pino-http";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { logSampleRateSchema } from "../config/env.js";
import { resolveRequestId } from "../utils/requestId.js";
import { resolveRequestLogLevel } from "../utils/requestLogLevel.js";

describe("resolveRequestLogLevel", () => {
  it("logs fast 2xx and 3xx responses when sampled in", () => {
    expect(
      resolveRequestLogLevel(200, 12, undefined, { sampleRate: 0.1, random: () => 0.05 }),
    ).toBe("info");
    expect(
      resolveRequestLogLevel(304, 12, undefined, { sampleRate: 0.1, random: () => 0.09 }),
    ).toBe("info");
  });

  it("silences fast 2xx and 3xx responses when sampled out", () => {
    expect(resolveRequestLogLevel(200, 12, undefined, { sampleRate: 0.1, random: () => 0.1 })).toBe(
      "silent",
    );
    expect(
      resolveRequestLogLevel(304, 12, undefined, { sampleRate: 0.1, random: () => 0.99 }),
    ).toBe("silent");
  });

  it("restores full logging when sampleRate is 1 and silences all fast 2xx/3xx when 0", () => {
    expect(resolveRequestLogLevel(200, 1, undefined, { sampleRate: 1, random: () => 0.999 })).toBe(
      "info",
    );
    expect(resolveRequestLogLevel(200, 1, undefined, { sampleRate: 0, random: () => 0 })).toBe(
      "silent",
    );
  });

  it("always logs 4xx and 5xx responses and thrown errors regardless of sampleRate", () => {
    expect(resolveRequestLogLevel(400, 5, undefined, { sampleRate: 0, random: () => 0.99 })).toBe(
      "warn",
    );
    expect(resolveRequestLogLevel(429, 5, undefined, { sampleRate: 0, random: () => 0.99 })).toBe(
      "warn",
    );
    expect(resolveRequestLogLevel(500, 5, undefined, { sampleRate: 0, random: () => 0.99 })).toBe(
      "error",
    );
    expect(
      resolveRequestLogLevel(200, 5, new Error("boom"), { sampleRate: 0, random: () => 0.99 }),
    ).toBe("error");
  });

  it("always logs slow 2xx and 3xx responses at or above the latency threshold", () => {
    expect(resolveRequestLogLevel(200, 500, undefined, { sampleRate: 0, random: () => 0.99 })).toBe(
      "info",
    );
    expect(resolveRequestLogLevel(304, 750, undefined, { sampleRate: 0, random: () => 0.99 })).toBe(
      "info",
    );
  });
});

describe("pinoHttp request log sampling integration", () => {
  it("preserves request id and serializers while sampling out fast 2xx and keeping errors", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) {
          lines.push(JSON.parse(line) as Record<string, unknown>);
        }
        callback();
      },
    });
    const testLogger = pino({ level: "info" }, stream);
    const app = express();
    app.use(
      pinoHttp({
        logger: testLogger,
        genReqId: (req) => resolveRequestId(req.headers["x-request-id"]),
        serializers: {
          req: (req: { id?: unknown; method?: string; url?: string }) => ({
            id: req.id,
            method: req.method,
            url: req.url?.split("?")[0],
          }),
          res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
        },
        customLogLevel: (_req, res, err) => {
          const startedAt = res[startTime];
          const elapsedMs = typeof startedAt === "number" ? Math.max(0, Date.now() - startedAt) : 0;
          return resolveRequestLogLevel(res.statusCode, elapsedMs, err, {
            sampleRate: 0.1,
            random: () => 0.9,
          });
        },
      }),
    );
    app.use((req, res, next) => {
      res.set("X-Request-Id", String(req.id));
      next();
    });
    app.get("/fast", (_req, res) => res.status(200).json({ ok: true }));
    app.get("/sampled-out-fail", (req, res) => {
      req.log.error({ err: new Error("downstream") }, "late failure");
      res.status(500).json({ ok: false });
    });

    const okRes = await request(app).get("/fast?token=secret").set("x-request-id", "req-fast-1");
    expect(okRes.status).toBe(200);
    expect(okRes.headers["x-request-id"]).toBe("req-fast-1");
    expect(lines).toHaveLength(0);

    const errRes = await request(app)
      .get("/sampled-out-fail?token=secret")
      .set("x-request-id", "req-err-1");
    expect(errRes.status).toBe(500);
    expect(errRes.headers["x-request-id"]).toBe("req-err-1");
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const manualLog = lines.find((entry) => entry.msg === "late failure");
    expect(manualLog?.req).toEqual({
      id: "req-err-1",
      method: "GET",
      url: "/sampled-out-fail",
    });
    const reqLog = lines.find((entry) => entry.res !== undefined);
    expect(reqLog?.req).toEqual({
      id: "req-err-1",
      method: "GET",
      url: "/sampled-out-fail",
    });
    expect(reqLog?.res).toEqual({ statusCode: 500 });
  });
});

describe("logSampleRateSchema", () => {
  it("treats unset and blank strings as the 0.1 default while preserving explicit 0", () => {
    expect(logSampleRateSchema.parse(undefined)).toBe(0.1);
    expect(logSampleRateSchema.parse("")).toBe(0.1);
    expect(logSampleRateSchema.parse("   ")).toBe(0.1);
    expect(logSampleRateSchema.parse("0")).toBe(0);
    expect(logSampleRateSchema.parse("0.25")).toBe(0.25);
    expect(logSampleRateSchema.parse("1")).toBe(1);
  });
});
