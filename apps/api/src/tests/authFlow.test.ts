import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { hashPassword, verifyPassword } from "../utils/password.js";
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing is really sent: the mail service is replaced and every database call is stubbed.
vi.mock("../services/mailService.js", () => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));

import { createApp } from "../app.js";
import { AuthToken } from "../models/AuthToken.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { SecurityEvent } from "../models/SecurityEvent.js";
import { User } from "../models/User.js";
import { hashToken, verifyAccessToken } from "../utils/tokens.js";

/**
 * The sign-in flows that every other feature depends on: register, login, refresh-token
 * rotation and logout. A regression here locks everyone out, or lets the wrong person in.
 */

const app = createApp();
const PASSWORD = "correct-horse-battery";
// A current hash, so a good sign-in does not also rewrite it (that is tested on its own).
const PASSWORD_HASH = await hashPassword(PASSWORD);
const USER_ID = new mongoose.Types.ObjectId();

function fakeUser(overrides: Record<string, unknown> = {}) {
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

type Conditions = Record<string, unknown>;

/** Case-insensitive, like the { locale: "en", strength: 2 } collation of the unique indexes. */
const matches = (doc: Conditions, conditions: Conditions): boolean =>
  Object.entries(conditions).every(([field, value]) =>
    field === "$or"
      ? (value as Conditions[]).some((branch) => matches(doc, branch))
      : String(doc[field]).toLowerCase() === String(value).toLowerCase(),
  );

/**
 * register: the duplicate lookup, answered from an in-memory list of existing accounts. The
 * query's conditions are evaluated as MongoDB would, so a wrong filter finds the wrong account.
 */
const registerLookup = (...accounts: Conditions[]) =>
  vi.spyOn(User, "findOne").mockImplementation(((filter: Conditions = {}) => {
    const conditions = [filter];
    const query = {
      or: (branches: Conditions[]) => {
        conditions.push({ $or: branches });
        return query;
      },
      collation: () => query,
      lean: () =>
        Promise.resolve(
          accounts.find((doc) => conditions.every((condition) => matches(doc, condition))) ?? null,
        ),
    };
    return query;
  }) as never);

/** login: User.findOne(...).select(...) */
const loginLookup = (value: unknown) =>
  vi.spyOn(User, "findOne").mockReturnValue({ select: () => Promise.resolve(value) } as never);

const cookieOf = (res: request.Response): string => {
  const raw = res.headers["set-cookie"] as unknown as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.find((c) => c.startsWith("commune_rt=")) ?? "";
};
const cookieValue = (cookie: string) => cookie.split(";")[0]!.split("=")[1] ?? "";

beforeEach(() => {
  vi.spyOn(RefreshToken, "create").mockResolvedValue({} as never);
  vi.spyOn(AuthToken, "deleteMany").mockResolvedValue({ deletedCount: 0 } as never);
  vi.spyOn(AuthToken, "create").mockResolvedValue({} as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/auth/register", () => {
  it("creates the account, hashes the password and starts a session", async () => {
    registerLookup();
    const create = vi
      .spyOn(User, "create")
      .mockImplementation((async (doc: object) =>
        fakeUser(doc as Record<string, unknown>)) as never);

    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "sam", email: "Sam@Example.com", password: PASSWORD });

    expect(res.status).toBe(201);
    expect(res.body.user.username).toBe("sam");
    expect(typeof res.body.accessToken).toBe("string");
    expect(verifyAccessToken(res.body.accessToken)).toBe(USER_ID.toString());
    // Never returned, and never stored as plain text.
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");
    const stored = create.mock.calls[0]![0] as unknown as { passwordHash: string; email: string };
    expect(stored.passwordHash).not.toBe(PASSWORD);
    expect(stored.passwordHash.startsWith("$scrypt$")).toBe(true);
    expect(await verifyPassword(PASSWORD, stored.passwordHash)).toBe(true);
    expect(stored.email).toBe("sam@example.com");
  });

  it("stores a username typed with capitals in lowercase", async () => {
    registerLookup();
    const create = vi
      .spyOn(User, "create")
      .mockImplementation((async (doc: object) =>
        fakeUser(doc as Record<string, unknown>)) as never);
    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "Sam_Dev", email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(201);
    expect((create.mock.calls[0]![0] as unknown as { username: string }).username).toBe("sam_dev");
    expect(res.body.user.username).toBe("sam_dev");
  });

  it("sets the refresh token as an httpOnly cookie limited to the auth routes", async () => {
    registerLookup();
    vi.spyOn(User, "create").mockResolvedValue(fakeUser() as never);
    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "sam", email: "sam@example.com", password: PASSWORD });
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(RefreshToken.create).toHaveBeenCalledTimes(1);
  });

  it("answers 409 when the email or username is taken", async () => {
    registerLookup(fakeUser());
    const create = vi.spyOn(User, "create");
    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "sam", email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(409);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["only the email", { username: "alex", email: "Sam@Example.com" }],
    ["only the username", { username: "Sam", email: "alex@example.com" }],
  ])("answers EMAIL_TAKEN when %s is taken, before hashing the password", async (_, taken) => {
    registerLookup(fakeUser(taken));
    const hash = vi.spyOn(crypto, "scrypt");
    // What the unique index answers if the lookup lets the request through.
    const create = vi
      .spyOn(User, "create")
      .mockRejectedValue(Object.assign(new Error("E11000 duplicate key"), { code: 11000 }));
    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "sam", email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("EMAIL_TAKEN");
    expect(hash).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("creates the account when another account uses a different email and username", async () => {
    registerLookup(fakeUser({ username: "alex", email: "alex@example.com" }));
    vi.spyOn(User, "create").mockImplementation((async (doc: object) =>
      fakeUser(doc as Record<string, unknown>)) as never);
    const res = await request(app)
      .post("/api/auth/register")
      .send({ username: "sam", email: "sam@example.com", password: PASSWORD });
    expect(res.status).toBe(201);
  });

  it("rejects a bad email, a short password and an invalid username", async () => {
    const create = vi.spyOn(User, "create");
    const send = (body: object) => request(app).post("/api/auth/register").send(body);
    expect((await send({ username: "sam", email: "nope", password: PASSWORD })).status).toBe(400);
    expect((await send({ username: "sam", email: "a@b.co", password: "short" })).status).toBe(400);
    expect(
      (await send({ username: "no spaces!", email: "a@b.co", password: PASSWORD })).status,
    ).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects disposable email domains including uppercase, +tags and subdomains", async () => {
    const findOne = vi.spyOn(User, "findOne");
    const create = vi.spyOn(User, "create");
    const emails = ["spam@mailinator.com", "Spam+1@MAILINATOR.COM", "bot@sub.yopmail.com"];

    for (const email of emails) {
      const res = await request(app)
        .post("/api/auth/register")
        .send({ username: "sam", email, password: PASSWORD });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Please use a permanent email address");
    }

    expect(findOne).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/login", () => {
  const login = (password = PASSWORD) =>
    request(app).post("/api/auth/login").send({ email: "sam@example.com", password });

  it("signs in with the right password", async () => {
    loginLookup(fakeUser());
    const res = await login();
    expect(res.status).toBe(200);
    expect(verifyAccessToken(res.body.accessToken)).toBe(USER_ID.toString());
    expect(cookieOf(res)).toMatch(/HttpOnly/i);
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 1 }),
    } as never);

    loginLookup(fakeUser());
    const wrongPassword = await login("not-the-password");
    loginLookup(null);
    const unknownEmail = await login();

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    // Same answer apart from the request id, which is unique to each request.
    const { requestId: _w, ...wrongPasswordBody } = wrongPassword.body;
    const { requestId: _u, ...unknownEmailBody } = unknownEmail.body;
    expect(wrongPasswordBody).toEqual(unknownEmailBody);
    expect(cookieOf(wrongPassword)).toBe("");
  });

  it("counts a wrong password, and only for accounts that exist", async () => {
    const count = vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 1 }),
    } as never);
    loginLookup(fakeUser());
    await login("not-the-password");
    expect(count).toHaveBeenCalledTimes(1);

    count.mockClear();
    loginLookup(null);
    await login("not-the-password");
    expect(count).not.toHaveBeenCalled();
  });

  it("locks the account after too many wrong passwords", async () => {
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 8 }),
    } as never);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    loginLookup(fakeUser());
    await login("not-the-password");
    const [, change] = update.mock.calls[0] as unknown as [unknown, { $set: { lockUntil: Date } }];
    expect(change.$set.lockUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses a locked account even with the right password, without saying why", async () => {
    loginLookup(fakeUser({ lockUntil: new Date(Date.now() + 60_000) }));
    const res = await login();
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid email or password");
  });

  it("refuses a suspended account", async () => {
    loginLookup(fakeUser({ banned: true }));
    const res = await login();
    expect(res.status).toBe(403);
    expect(cookieOf(res)).toBe("");
  });

  it("keeps an older bcrypt hash working and replaces it after the good sign-in", async () => {
    const old = bcrypt.hashSync(PASSWORD, 4);
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    loginLookup(fakeUser({ passwordHash: old }));
    const res = await login();
    expect(res.status).toBe(200);
    // Only the hash that was just verified is replaced, so a newer password is never overwritten.
    const [filter, change] = update.mock.calls[0] as unknown as [
      { _id: unknown; passwordHash: string },
      { $set: { passwordHash: string } },
    ];
    expect(filter).toEqual({ _id: USER_ID, passwordHash: old });
    expect(change.$set.passwordHash.startsWith("$scrypt$")).toBe(true);
    expect(await verifyPassword(PASSWORD, change.$set.passwordHash)).toBe(true);
  });

  it("does not rewrite a hash that is already current, or after a wrong password", async () => {
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    loginLookup(fakeUser());
    expect((await login()).status).toBe(200);
    loginLookup(fakeUser({ passwordHash: bcrypt.hashSync(PASSWORD, 4) }));
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      select: () => Promise.resolve({ failedLogins: 1 }),
    } as never);
    expect((await login("wrong-password-here")).status).toBe(401);
    expect(update).not.toHaveBeenCalled();
  });

  it("still signs in when the hash upgrade cannot be saved", async () => {
    vi.spyOn(User, "updateOne").mockRejectedValue(new Error("database down"));
    loginLookup(fakeUser({ passwordHash: bcrypt.hashSync(PASSWORD, 4) }));
    expect((await login()).status).toBe(200);
  });

  it("clears the failure counter after a good login", async () => {
    const update = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    loginLookup(fakeUser({ failedLogins: 3 }));
    const res = await login();
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      { _id: USER_ID },
      { $set: { failedLogins: 0, lockUntil: null } },
    );
  });

  it("ties the session to the version the password was checked against", async () => {
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    loginLookup(fakeUser({ sessionVersion: 3 }));
    expect((await login()).status).toBe(200);
    expect(vi.mocked(RefreshToken.create).mock.calls[0]?.[0]).toMatchObject({ sessionVersion: 3 });
  });
});

describe("POST /api/auth/refresh", () => {
  const TOKEN = "t".repeat(64);
  const refresh = (token?: string) => {
    const req = request(app).post("/api/auth/refresh");
    return token ? req.set("Cookie", `commune_rt=${token}`) : req;
  };

  const FAMILY = new Types.ObjectId();
  const live = (extra: object = {}) => ({
    _id: new Types.ObjectId(),
    user: USER_ID,
    family: FAMILY,
    expiresAt: new Date(Date.now() + 60_000),
    ...extra,
  });
  const consume = (doc: unknown) =>
    vi.spyOn(RefreshToken, "findOneAndUpdate").mockResolvedValue(doc as never);
  const earlier = (doc: unknown) =>
    vi.spyOn(RefreshToken, "findOne").mockResolvedValue(doc as never);

  it("swaps the old token for a new one in the same family", async () => {
    const mark = consume(live());
    vi.spyOn(User, "findById").mockResolvedValue(fakeUser() as never);

    const res = await refresh(TOKEN);

    expect(res.status).toBe(200);
    expect(verifyAccessToken(res.body.accessToken)).toBe(USER_ID.toString());
    // Only an unused token is taken, and it is marked used rather than deleted...
    expect(mark.mock.calls[0]?.[0]).toEqual({ tokenHash: hashToken(TOKEN), usedAt: null });
    // ...and a different one is issued in its place, in the same family.
    expect(RefreshToken.create).toHaveBeenCalledTimes(1);
    expect(vi.mocked(RefreshToken.create).mock.calls[0]?.[0]).toMatchObject({ family: FAMILY });
    expect(cookieValue(cookieOf(res))).not.toBe(TOKEN);
    expect(cookieValue(cookieOf(res))).not.toBe("");
  });

  it("starts a family for a token from before families existed", async () => {
    const doc = live({ family: undefined });
    consume(doc);
    vi.spyOn(User, "findById").mockResolvedValue(fakeUser() as never);
    expect((await refresh(TOKEN)).status).toBe(200);
    expect(vi.mocked(RefreshToken.create).mock.calls[0]?.[0]).toMatchObject({ family: doc._id });
  });

  it("answers 401 without a cookie", async () => {
    const mark = vi.spyOn(RefreshToken, "findOneAndUpdate");
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(mark).not.toHaveBeenCalled();
  });

  it("rejects a token that never existed, and clears the cookie", async () => {
    consume(null);
    earlier(null);
    const remove = vi.spyOn(RefreshToken, "deleteMany");
    const res = await refresh(TOKEN);
    expect(res.status).toBe(401);
    expect(cookieOf(res)).toMatch(/commune_rt=;/);
    expect(RefreshToken.create).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("ends every session in the family when a used token comes back after the grace period", async () => {
    consume(null);
    earlier(live({ usedAt: new Date(Date.now() - 60_000) }));
    const remove = vi.spyOn(RefreshToken, "deleteMany").mockResolvedValue({} as never);

    const res = await refresh(TOKEN);

    expect(res.status).toBe(401);
    expect(cookieOf(res)).toMatch(/commune_rt=;/);
    expect(remove).toHaveBeenCalledWith({ $or: [{ family: FAMILY }, { _id: FAMILY }] });
    expect(vi.mocked(SecurityEvent.insertMany).mock.calls[0]?.[0]).toMatchObject([
      { user: USER_ID, type: "refresh_reuse" },
    ]);
    expect(RefreshToken.create).not.toHaveBeenCalled();
  });

  it("lets a second tab refresh within the grace period without ending anything", async () => {
    consume(null);
    earlier(live({ usedAt: new Date(Date.now() - 2_000) }));
    vi.spyOn(User, "findById").mockResolvedValue(fakeUser() as never);
    const remove = vi.spyOn(RefreshToken, "deleteMany");

    const res = await refresh(TOKEN);

    expect(res.status).toBe(200);
    expect(remove).not.toHaveBeenCalled();
    expect(SecurityEvent.insertMany).not.toHaveBeenCalled();
    expect(vi.mocked(RefreshToken.create).mock.calls[0]?.[0]).toMatchObject({ family: FAMILY });
  });

  it("rejects a token from before the password changed, used or not", async () => {
    vi.spyOn(User, "findById").mockResolvedValue(fakeUser({ sessionVersion: 1 }) as never);

    // Tokens from before versions existed have none, which counts as 0.
    for (const old of [live(), live({ sessionVersion: 0 })]) {
      consume(old);
      expect((await refresh(TOKEN)).status).toBe(401);
    }
    consume(null);
    earlier(live({ usedAt: new Date(Date.now() - 2_000) }));
    expect((await refresh(TOKEN)).status).toBe(401);
    expect(RefreshToken.create).not.toHaveBeenCalled();

    consume(live({ sessionVersion: 1 }));
    expect((await refresh(TOKEN)).status).toBe(200);
    expect(vi.mocked(RefreshToken.create).mock.calls[0]?.[0]).toMatchObject({ sessionVersion: 1 });
  });

  it("rejects an expired token", async () => {
    consume(live({ expiresAt: new Date(Date.now() - 1000) }));
    const res = await refresh(TOKEN);
    expect(res.status).toBe(401);
    expect(RefreshToken.create).not.toHaveBeenCalled();
  });

  it("ends the session of a suspended or deleted account", async () => {
    consume(live());
    const findUser = vi.spyOn(User, "findById");

    findUser.mockResolvedValue(fakeUser({ banned: true }) as never);
    expect((await refresh(TOKEN)).status).toBe(401);

    findUser.mockResolvedValue(null as never);
    expect((await refresh(TOKEN)).status).toBe(401);
    expect(RefreshToken.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/logout", () => {
  it("deletes the session and clears the cookie", async () => {
    const remove = vi.spyOn(RefreshToken, "deleteOne").mockResolvedValue({} as never);
    const res = await request(app).post("/api/auth/logout").set("Cookie", "commune_rt=abc123");
    expect(res.status).toBe(204);
    expect(remove).toHaveBeenCalledWith({ tokenHash: hashToken("abc123") });
    expect(cookieOf(res)).toMatch(/commune_rt=;/);
  });

  it("still succeeds when there is no session", async () => {
    const remove = vi.spyOn(RefreshToken, "deleteOne");
    const res = await request(app).post("/api/auth/logout");
    expect(res.status).toBe(204);
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("access tokens", () => {
  it("are refused on protected routes when missing or not valid", async () => {
    expect((await request(app).post("/api/posts").send({ content: "hi" })).status).toBe(401);
    const bad = await request(app)
      .post("/api/posts")
      .set("Authorization", "Bearer not-a-real-token")
      .send({ content: "hi" });
    expect(bad.status).toBe(401);
  });
});
