import { hashPassword } from "../utils/password.js";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/mailService.js", () => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));

import { createApp } from "../app.js";
import { AuthToken } from "../models/AuthToken.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { SecurityEvent } from "../models/SecurityEvent.js";
import { User } from "../models/User.js";
import { recordSecurityEvent } from "../services/securityEvents.js";
import { describeDevice, truncateIp } from "../utils/clientInfo.js";
import { signAccessToken } from "../utils/tokens.js";
import { call } from "./helpers.js";

const app = createApp();
const OWNER = new mongoose.Types.ObjectId();
const OTHER = new mongoose.Types.ObjectId();
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0";

afterEach(() => vi.restoreAllMocks());

describe("what is kept about the device", () => {
  it("truncates IPv4 to a /24", () => {
    expect(truncateIp("203.0.113.77")).toBe("203.0.113.0/24");
    expect(truncateIp("::ffff:203.0.113.77")).toBe("203.0.113.0/24");
  });

  it("truncates IPv6 to a /48", () => {
    expect(truncateIp("2001:db8:1234:5678:9abc:def0:1234:5678")).toBe("2001:db8:1234::/48");
    expect(truncateIp("2001:db8::1")).toBe("2001:db8:0::/48");
    expect(truncateIp("::1")).toBe("0:0:0::/48");
  });

  it("keeps nothing for a missing or invalid address", () => {
    expect(truncateIp(undefined)).toBeNull();
    expect(truncateIp("not an address")).toBeNull();
  });

  it("reduces a user agent to browser and system", () => {
    expect(describeDevice(FIREFOX)).toBe("Firefox on Windows");
    expect(
      describeDevice(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari on iOS");
    expect(describeDevice("curl/8.0")).toBe("Unknown device");
    expect(describeDevice(undefined)).toBe("Unknown device");
  });

  it("never lets the raw user agent into the answer", () => {
    expect(describeDevice(FIREFOX)).not.toMatch(/rv:|Gecko|10\.0/);
  });
});

describe("recordSecurityEvent", () => {
  it("stores the event with the reduced network and device", async () => {
    const insert = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    await recordSecurityEvent(OWNER, "sign_in", {
      ip: "203.0.113.0/24",
      device: "Firefox on Windows",
    });
    expect(insert).toHaveBeenCalledWith(
      [{ user: OWNER, type: "sign_in", ip: "203.0.113.0/24", device: "Firefox on Windows" }],
      { writeConcern: { w: 1 } },
    );
  });

  it("never throws, so a logging failure cannot stop a sign-in", async () => {
    vi.spyOn(SecurityEvent, "insertMany").mockRejectedValue(new Error("database down"));
    await expect(recordSecurityEvent(OWNER, "sign_in")).resolves.toBeUndefined();
  });
});

const SIGN_IN_PASSWORD = "correct-horse-battery";
const SIGN_IN_HASH = await hashPassword(SIGN_IN_PASSWORD);

describe("events are written for each action", () => {
  const password = SIGN_IN_PASSWORD;
  const user = {
    _id: OWNER,
    username: "sam",
    email: "sam@example.com",
    bio: "",
    avatarUrl: null,
    role: "user",
    plusUntil: null,
    emailVerified: true,
    banned: false,
    failedLogins: 0,
    lockUntil: null,
    passwordHash: SIGN_IN_HASH,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };

  beforeEach(() => {
    vi.spyOn(RefreshToken, "create").mockResolvedValue({} as never);
    vi.spyOn(AuthToken, "deleteMany").mockResolvedValue({} as never);
  });

  const written = (insert: { mock: { calls: unknown[][] } }) =>
    (insert.mock.calls[0]?.[0] as { type: string; ip: string; device: string }[])[0];

  it("records a sign-in with the truncated network and the device", async () => {
    const insert = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(User, "findOne").mockReturnValue({ select: () => Promise.resolve(user) } as never);
    const res = await request(app)
      .post("/api/auth/login")
      .set("User-Agent", FIREFOX)
      .send({ email: user.email, password });
    expect(res.status).toBe(200);
    const event = written(insert);
    expect(event?.type).toBe("sign_in");
    expect(event?.device).toBe("Firefox on Windows");
    expect(event?.ip).toMatch(/\.0\/24$|^0:0:0::\/48$/);
    expect(JSON.stringify(insert.mock.calls)).not.toContain(password);
  });

  it("records nothing for a wrong password", async () => {
    const insert = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(User, "findOne").mockReturnValue({ select: () => Promise.resolve(user) } as never);
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 1 }),
    } as never);
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "wrong-password-1" });
    expect(res.status).toBe(401);
    expect(insert).not.toHaveBeenCalled();
  });

  it("records a lockout after too many wrong passwords", async () => {
    const insert = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(User, "findOne").mockReturnValue({ select: () => Promise.resolve(user) } as never);
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 8 }),
    } as never);
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "wrong-password-1" });
    expect(written(insert)?.type).toBe("account_locked");
  });

  it("records a password reset", async () => {
    const insert = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(AuthToken, "findOneAndDelete").mockResolvedValue({
      user: OWNER,
      expiresAt: new Date(Date.now() + 60_000),
    } as never);
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(RefreshToken, "deleteMany").mockResolvedValue({} as never);
    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "a".repeat(96), password: "a-new-long-password" });
    expect(res.status).toBe(204);
    expect(written(insert)?.type).toBe("password_reset");
  });

  it("records an email verification", async () => {
    const insert = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(AuthToken, "findOneAndDelete").mockResolvedValue({
      user: OWNER,
      expiresAt: new Date(Date.now() + 60_000),
    } as never);
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await request(app)
      .post("/api/auth/verify-email")
      .send({ token: "a".repeat(96) });
    expect(res.status).toBe(204);
    expect(written(insert)?.type).toBe("email_verified");
  });
});

describe("GET /api/users/me/security-events", () => {
  const token = signAccessToken(OWNER.toString());

  function rows(n: number) {
    return Array.from({ length: n }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      type: "sign_in",
      ip: "203.0.113.0/24",
      device: "Firefox on Windows",
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)),
    }));
  }

  function mockFind(result: unknown[]) {
    return vi.spyOn(SecurityEvent, "find").mockImplementation((() => {
      const q: Record<string, unknown> = {};
      for (const m of ["sort", "limit"]) q[m] = () => q;
      q.lean = () => Promise.resolve(result);
      return q;
    }) as never);
  }

  it("needs a sign-in", async () => {
    expect((await call(app, "get", "/api/users/me/security-events")).status).toBe(401);
  });

  it("only ever looks up the signed-in person's own events", async () => {
    const find = mockFind([]);
    // Naming someone else in the query changes nothing: the owner comes from the session.
    await call(app, "get", `/api/users/me/security-events?user=${OTHER.toString()}`, token);
    expect(find).toHaveBeenCalledTimes(1);
    const filter = find.mock.calls[0]![0] as unknown as { user: mongoose.Types.ObjectId };
    expect(filter.user.toString()).toBe(OWNER.toString());
  });

  it("returns a page with a cursor and never caches it", async () => {
    mockFind(rows(21));
    const res = await call(app, "get", "/api/users/me/security-events", token);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.items).toHaveLength(20);
    expect(res.body.nextCursor).toBe(res.body.items[19].id);
    expect(res.body.items[0]).toEqual({
      id: expect.any(String),
      type: "sign_in",
      ip: "203.0.113.0/24",
      device: "Firefox on Windows",
      createdAt: expect.any(String),
    });
  });

  it("continues after the cursor", async () => {
    const find = mockFind([]);
    const cursor = new mongoose.Types.ObjectId().toString();
    await call(app, "get", `/api/users/me/security-events?cursor=${cursor}`, token);
    const filter = find.mock.calls[0]![0] as unknown as { _id: { $lt: mongoose.Types.ObjectId } };
    expect(filter._id.$lt.toString()).toBe(cursor);
  });
});
