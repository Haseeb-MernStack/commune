import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/mailService.js", () => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));
// The per-address and daily email limits are tested on their own; here a send is always allowed.
vi.mock("../services/mailQuota.js", () => ({ reserveMail: vi.fn().mockResolvedValue(undefined) }));

import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { AuthToken } from "../models/AuthToken.js";
import { PendingSignup } from "../models/PendingSignup.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User } from "../models/User.js";
import { sendMail } from "../services/mailService.js";
import { reserveMail } from "../services/mailQuota.js";
import { hashToken } from "../utils/tokens.js";

/**
 * REQUIRE_VERIFIED_EMAIL=true: an account only exists for someone who opened the emailed link.
 */

const app = createApp();
const PASSWORD = "correct-horse-battery";
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
const USER_ID = new mongoose.Types.ObjectId();
const TOKEN = "a".repeat(96);
const mail = vi.mocked(sendMail);

function user(overrides: Record<string, unknown> = {}) {
  return {
    _id: USER_ID,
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
    passwordHash: PASSWORD_HASH,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

/** register: the duplicate lookup finds nobody, or the given account. */
const lookup = (found: unknown = null) =>
  vi.spyOn(User, "findOne").mockReturnValue({
    collation: () => ({ lean: () => Promise.resolve(found) }),
  } as never);

const body = { username: "sam", email: "sam@example.com", password: PASSWORD };

beforeEach(() => {
  env.REQUIRE_VERIFIED_EMAIL = true;
  mail.mockClear();
  vi.mocked(reserveMail).mockClear();
  vi.spyOn(RefreshToken, "create").mockResolvedValue({} as never);
  vi.spyOn(AuthToken, "deleteMany").mockResolvedValue({} as never);
  vi.spyOn(AuthToken, "create").mockResolvedValue({} as never);
});

afterEach(() => {
  env.REQUIRE_VERIFIED_EMAIL = false;
  vi.restoreAllMocks();
});

describe("registering when confirmed emails are required", () => {
  it("creates no account and no session, only a pending sign-up and an email", async () => {
    lookup();
    const create = vi.spyOn(User, "create");
    const pending = vi.spyOn(PendingSignup, "updateOne").mockResolvedValue({} as never);

    const res = await request(app).post("/api/auth/register").send(body);

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ verificationRequired: true, email: "sam@example.com" });
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    expect(RefreshToken.create).not.toHaveBeenCalled();

    const [filter, update, options] = pending.mock.calls[0] as unknown as [
      { email: string },
      { $set: { username: string; passwordHash: string; tokenHash: string } },
      { upsert: boolean },
    ];
    expect(filter).toEqual({ email: "sam@example.com" });
    expect(options.upsert).toBe(true);
    // The password is stored hashed, and the link token only as its hash.
    expect(update.$set.passwordHash).not.toBe(PASSWORD);
    expect(await bcrypt.compare(PASSWORD, update.$set.passwordHash)).toBe(true);
    const sent = mail.mock.calls[0]![0];
    expect(sent.to).toBe("sam@example.com");
    const token = /verify-email\?token=([0-9a-f]+)/.exec(sent.text)?.[1] ?? "";
    expect(token.length).toBeGreaterThan(40);
    expect(update.$set.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(pending.mock.calls)).not.toContain(PASSWORD);
  });

  it("still refuses an address or username that already has an account", async () => {
    lookup(user());
    const pending = vi.spyOn(PendingSignup, "updateOne");
    const res = await request(app).post("/api/auth/register").send(body);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("EMAIL_TAKEN");
    expect(pending).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
  });

  it("reports an email that could not be sent, so the person is not left waiting", async () => {
    lookup();
    vi.spyOn(PendingSignup, "updateOne").mockResolvedValue({} as never);
    mail.mockRejectedValueOnce(new Error("provider down"));
    const res = await request(app).post("/api/auth/register").send(body);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("BAD_GATEWAY");
  });

  it("checks the email limits before replacing a link the person already has", async () => {
    lookup();
    const pending = vi.spyOn(PendingSignup, "updateOne").mockResolvedValue({} as never);
    vi.mocked(reserveMail).mockRejectedValueOnce(
      Object.assign(new Error("limit"), { name: "QuotaError" }),
    );
    const res = await request(app).post("/api/auth/register").send(body);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(pending).not.toHaveBeenCalled();
  });
});

describe("opening the confirmation link of a new sign-up", () => {
  const pendingDoc = (expiresAt = new Date(Date.now() + 60_000)) => ({
    email: "sam@example.com",
    username: "sam",
    passwordHash: PASSWORD_HASH,
    expiresAt,
  });
  const exists = (found: unknown) =>
    vi.spyOn(User, "exists").mockReturnValue({ collation: () => Promise.resolve(found) } as never);

  it("creates the account with a confirmed address and signs the person in", async () => {
    const consume = vi
      .spyOn(PendingSignup, "findOneAndDelete")
      .mockResolvedValue(pendingDoc() as never);
    exists(null);
    const create = vi.spyOn(User, "create").mockResolvedValue(user() as never);

    const res = await request(app).post("/api/auth/verify-email").send({ token: TOKEN });

    expect(res.status).toBe(200);
    expect(consume).toHaveBeenCalledWith({ tokenHash: hashToken(TOKEN) });
    expect(create).toHaveBeenCalledWith({
      username: "sam",
      email: "sam@example.com",
      passwordHash: PASSWORD_HASH,
      emailVerified: true,
    });
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.headers["set-cookie"]).toBeDefined();
  });

  it("refuses an expired link without creating anything", async () => {
    vi.spyOn(PendingSignup, "findOneAndDelete").mockResolvedValue(
      pendingDoc(new Date(Date.now() - 1000)) as never,
    );
    const create = vi.spyOn(User, "create");
    const res = await request(app).post("/api/auth/verify-email").send({ token: TOKEN });
    expect(res.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it("says so when the username or address was taken in the meantime", async () => {
    vi.spyOn(PendingSignup, "findOneAndDelete").mockResolvedValue(pendingDoc() as never);
    exists({ _id: USER_ID });
    const create = vi.spyOn(User, "create");
    const res = await request(app).post("/api/auth/verify-email").send({ token: TOKEN });
    expect(res.status).toBe(409);
    expect(create).not.toHaveBeenCalled();
  });

  it("falls back to confirming an existing account that had not confirmed yet", async () => {
    vi.spyOn(PendingSignup, "findOneAndDelete").mockResolvedValue(null as never);
    vi.spyOn(AuthToken, "findOneAndDelete").mockResolvedValue({
      user: USER_ID,
      expiresAt: new Date(Date.now() + 60_000),
    } as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await request(app).post("/api/auth/verify-email").send({ token: TOKEN });
    expect(res.status).toBe(204);
    expect(update).toHaveBeenCalledWith({ _id: USER_ID }, { $set: { emailVerified: true } });
  });
});

describe("signing in with an unconfirmed address", () => {
  const find = (value: unknown) =>
    vi.spyOn(User, "findOne").mockReturnValue({ select: () => Promise.resolve(value) } as never);

  it("is refused with a code the app can act on, after the password was checked", async () => {
    find(user({ emailVerified: false }));
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("EMAIL_NOT_VERIFIED");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(RefreshToken.create).not.toHaveBeenCalled();
  });

  it("does not reveal anything with a wrong password", async () => {
    find(user({ emailVerified: false }));
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 1 }),
    } as never);
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "sam@example.com", password: "wrong-password-1" });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("still lets confirmed accounts in", async () => {
    find(user());
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(200);
  });

  it("lets an unconfirmed account in again when the requirement is off", async () => {
    env.REQUIRE_VERIFIED_EMAIL = false;
    find(user({ emailVerified: false }));
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(200);
  });

  it("ends an existing session of an unconfirmed account at the next refresh", async () => {
    vi.spyOn(RefreshToken, "findOneAndDelete").mockResolvedValue({
      user: USER_ID,
      expiresAt: new Date(Date.now() + 60_000),
    } as never);
    vi.spyOn(User, "findById").mockResolvedValue(user({ emailVerified: false }) as never);
    const res = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", `commune_rt=${"t".repeat(64)}`);
    expect(res.status).toBe(401);
    expect(RefreshToken.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/request-verification", () => {
  const ask = (email = "sam@example.com") =>
    request(app).post("/api/auth/request-verification").send({ email });
  const pendingLookup = (value: unknown) =>
    vi
      .spyOn(PendingSignup, "findOne")
      .mockReturnValue({ lean: () => Promise.resolve(value) } as never);
  const accountLookup = (value: unknown) =>
    vi
      .spyOn(User, "findOne")
      .mockReturnValue({ select: () => ({ lean: () => Promise.resolve(value) }) } as never);

  it("sends a new link for a pending sign-up, keeping its password", async () => {
    pendingLookup({ email: "sam@example.com", username: "sam" });
    const update = vi.spyOn(PendingSignup, "updateOne").mockResolvedValue({} as never);
    const res = await ask();
    expect(res.status).toBe(204);
    expect(mail).toHaveBeenCalledTimes(1);
    const [, change, options] = update.mock.calls[0] as unknown as [
      unknown,
      { $set: Record<string, unknown> },
      { upsert: boolean },
    ];
    expect(change.$set).not.toHaveProperty("passwordHash");
    expect(options.upsert).toBe(false);
  });

  it("sends a new link for an older account that never confirmed", async () => {
    pendingLookup(null);
    const found = accountLookup({ _id: USER_ID, email: "sam@example.com", username: "sam" });
    const res = await ask();
    expect(res.status).toBe(204);
    expect(found).toHaveBeenCalledWith({
      email: "sam@example.com",
      emailVerified: false,
      banned: false,
    });
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("answers the same and sends nothing for an address nobody has used", async () => {
    pendingLookup(null);
    accountLookup(null);
    const res = await ask("nobody@example.com");
    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    expect(mail).not.toHaveBeenCalled();
  });

  it("answers 204 even when sending fails, so failures cannot be told apart", async () => {
    pendingLookup({ email: "sam@example.com", username: "sam" });
    vi.spyOn(PendingSignup, "updateOne").mockResolvedValue({} as never);
    mail.mockRejectedValueOnce(new Error("provider down"));
    expect((await ask()).status).toBe(204);
  });

  it("rejects something that is not an email address", async () => {
    expect((await ask("not-an-email")).status).toBe(400);
  });
});

describe("starting in production", () => {
  async function start(vars: Record<string, string>) {
    const saved = { ...process.env };
    Object.assign(process.env, {
      NODE_ENV: "production",
      REQUIRE_VERIFIED_EMAIL: "true",
      ...vars,
    });
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.resetModules();
    try {
      await import("../config/env.js");
      return { exited: false, log: "" };
    } catch {
      return { exited: exit.mock.calls.length > 0, log: log.mock.calls.flat().join("\n") };
    } finally {
      process.env = saved;
      vi.resetModules();
    }
  }

  it("refuses to start without a mail key", async () => {
    const out = await start({ RESEND_API_KEY: "", EMAIL_FROM: "Commune <hi@example.com>" });
    expect(out.exited).toBe(true);
    expect(out.log).toContain("RESEND_API_KEY");
  });

  it("refuses to start with Resend's test sender", async () => {
    const out = await start({ RESEND_API_KEY: "re_key", EMAIL_FROM: "" });
    expect(out.exited).toBe(true);
    expect(out.log).toContain("test sender");
  });
});
