import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing is really sent: the mail service is replaced and every database call is stubbed.
vi.mock("../services/mailService.js", () => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));

import { createApp } from "../app.js";
import { AuthToken } from "../models/AuthToken.js";
import { QuotaLog } from "../models/QuotaLog.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { SecurityEvent } from "../models/SecurityEvent.js";
import { User } from "../models/User.js";
import { invalidateAccount } from "../services/accountCache.js";
import { REFRESH_COOKIE } from "../services/authService.js";
import { sendMail } from "../services/mailService.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { hashToken, signAccessToken } from "../utils/tokens.js";

const app = createApp();
const USER_ID = "507f1f77bcf86cd799439011";
const auth = { Authorization: `Bearer ${signAccessToken(USER_ID)}` };
const CURRENT = "correct-horse-battery";
const NEXT = "a-new-long-password";
const currentHash = await hashPassword(CURRENT);

interface Stored {
  banned?: boolean;
  lockUntil?: Date | null;
  sessionVersion?: number;
}

/** One stored account, answered with and without `.lean()` because both are used. */
function stubUser(extra: Stored = {}) {
  const user = {
    _id: USER_ID,
    username: "sam",
    email: "sam@example.com",
    role: "user",
    banned: false,
    emailVerified: true,
    passwordHash: currentHash,
    failedLogins: 0,
    lockUntil: null,
    createdAt: new Date(),
    ...extra,
  };
  vi.spyOn(User, "findById").mockReturnValue({
    select: () => Object.assign(Promise.resolve(user), { lean: () => Promise.resolve(user) }),
  } as never);
}

const spies = () => ({
  update: vi.spyOn(User, "updateOne").mockResolvedValue({ matchedCount: 1 } as never),
  failed: vi
    .spyOn(User, "findOneAndUpdate")
    .mockReturnValue({ select: () => Promise.resolve({ failedLogins: 1 }) } as never),
  sessions: vi.spyOn(RefreshToken, "deleteMany").mockResolvedValue({} as never),
  created: vi.spyOn(RefreshToken, "create").mockResolvedValue({} as never),
  resetLinks: vi.spyOn(AuthToken, "deleteMany").mockResolvedValue({} as never),
  events: vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never),
});
let db: ReturnType<typeof spies>;

beforeEach(() => {
  vi.mocked(sendMail).mockReset().mockResolvedValue(undefined);
  invalidateAccount(USER_ID);
  stubUser();
  db = spies();
});

afterEach(() => vi.restoreAllMocks());

const change = (body: object = { currentPassword: CURRENT, newPassword: NEXT }) =>
  request(app).post("/api/me/password").set(auth).send(body);

const eventTypes = () =>
  db.events.mock.calls.flatMap(([rows]) =>
    (rows as unknown as { type: string }[]).map((r) => r.type),
  );

function expectNothingChanged() {
  expect(db.update).not.toHaveBeenCalled();
  expect(db.sessions).not.toHaveBeenCalled();
  expect(db.created).not.toHaveBeenCalled();
  expect(sendMail).not.toHaveBeenCalled();
}

describe("POST /api/me/password", () => {
  it("needs a signed-in person", async () => {
    const res = await request(app)
      .post("/api/me/password")
      .send({ currentPassword: CURRENT, newPassword: NEXT });
    expect(res.status).toBe(401);
    expectNothingChanged();
  });

  it("refuses a new password that is too short or the same as the current one", async () => {
    expect((await change({ currentPassword: CURRENT, newPassword: "short" })).status).toBe(400);
    const same = await change({ currentPassword: CURRENT, newPassword: CURRENT });
    expect(same.status).toBe(400);
    expect(same.body.error).toMatch(/different from your current one/);
    // Typed in another Unicode form it is still the same password: hashing makes both one.
    const wide = await change({
      currentPassword: CURRENT,
      newPassword: CURRENT.replace("c", "ｃ"),
    });
    expect(wide.status).toBe(400);
    expectNothingChanged();
  });

  it("stores the new password, ends the other sessions and starts a new one here", async () => {
    const res = await change();
    expect(res.status).toBe(200);

    const [filter, { $set }] = db.update.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { $set: { passwordHash: string } },
    ];
    // Only the hash that was checked is replaced.
    expect(filter).toEqual({ _id: USER_ID, passwordHash: currentHash });
    expect(await verifyPassword(NEXT, $set.passwordHash)).toBe(true);

    expect(db.sessions).toHaveBeenCalledWith({ user: USER_ID });
    expect(db.resetLinks).toHaveBeenCalledWith({ user: USER_ID, purpose: "reset_password" });
    // The session in the answer is made after the old ones are gone, so it is the one that stays.
    expect(db.created.mock.invocationCallOrder[0]).toBeGreaterThan(
      db.sessions.mock.invocationCallOrder[0]!,
    );
    const cookie = new RegExp(`${REFRESH_COOKIE}=([^;]+)`).exec(String(res.get("Set-Cookie")))?.[1];
    expect(db.created).toHaveBeenCalledWith(
      expect.objectContaining({ user: USER_ID, tokenHash: hashToken(cookie!) }),
    );
    expect(res.body).toMatchObject({ user: { username: "sam" }, accessToken: expect.any(String) });
    expect(JSON.stringify(res.body)).not.toContain("scrypt");
    expect(eventTypes()).toEqual(["password_changed"]);
  });

  it("moves the account to a new session version in the same write as the password", async () => {
    stubUser({ sessionVersion: 4 });
    expect((await change()).status).toBe(200);
    expect(db.update.mock.calls[0]![1]).toMatchObject({
      $set: { passwordHash: expect.any(String), sessionVersion: 5 },
    });
    expect(db.created).toHaveBeenCalledWith(expect.objectContaining({ sessionVersion: 5 }));
  });

  it("finishes the change when the old sessions cannot be deleted", async () => {
    db.sessions.mockRejectedValue(new Error("database is busy"));
    const res = await change();
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(eventTypes()).toEqual(["password_changed"]);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
  });

  it("changes nothing when the open reset links cannot be deleted", async () => {
    db.resetLinks.mockRejectedValue(new Error("database is busy"));
    expect((await change()).status).toBe(500);
    expectNothingChanged();
  });

  it("refuses a wrong current password and counts it towards the sign-in lock", async () => {
    const res = await change({ currentPassword: "not-my-password", newPassword: NEXT });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("That password is not correct");
    expect(db.failed).toHaveBeenCalledWith(
      { _id: USER_ID },
      { $inc: { failedLogins: 1 } },
      expect.anything(),
    );
    expectNothingChanged();
  });

  it("locks the account on the last allowed wrong password", async () => {
    db.failed.mockReturnValue({ select: () => Promise.resolve({ failedLogins: 8 }) } as never);
    const res = await change({ currentPassword: "not-my-password", newPassword: NEXT });
    expect(res.status).toBe(403);
    expect(db.update).toHaveBeenCalledWith(
      { _id: USER_ID },
      { $set: { failedLogins: 0, lockUntil: expect.any(Date) } },
    );
    expect(eventTypes()).toEqual(["account_locked"]);
  });

  it("refuses even the right password while the account is locked", async () => {
    stubUser({ lockUntil: new Date(Date.now() + 60_000) });
    const res = await change();
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("That password is not correct");
    expect(db.failed).not.toHaveBeenCalled();
    expectNothingChanged();
  });

  it("refuses a suspended account", async () => {
    stubUser({ banned: true });
    expect((await change()).status).toBe(403);
    expectNothingChanged();
  });

  it("ends no session when the password was replaced in the meantime", async () => {
    db.update.mockResolvedValue({ matchedCount: 0 } as never);
    expect((await change()).status).toBe(409);
    expect(db.sessions).not.toHaveBeenCalled();
    expect(db.created).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("emails the owner a notice without a link or the password", async () => {
    await change().set("User-Agent", "Mozilla/5.0 (Windows NT 10.0) Firefox/140.0");
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    const mail = vi.mocked(sendMail).mock.calls[0]![0];
    expect(mail.to).toBe("sam@example.com");
    expect(mail.text).toContain("Firefox on Windows");
    for (const part of [mail.text, mail.html]) {
      expect(part).not.toMatch(/https?:|token|a-new-long-password|correct-horse/);
    }
  });

  it("changes the password even when the notice cannot be sent", async () => {
    vi.mocked(sendMail).mockRejectedValue(new Error("mail is down"));
    expect((await change()).status).toBe(200);
    // Over the mail limit: no email, same answer.
    vi.mocked(sendMail).mockClear();
    vi.spyOn(QuotaLog, "countDocuments").mockResolvedValue(1000 as never);
    expect((await change()).status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
