import type { Request, Response } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ACTIVE_TOKENS, TOKEN_PREFIX, createApiTokenSchema } from "@commune/shared";
import { createApp } from "../app.js";
import { requireAuth, TOKEN_REQUESTS_PER_MINUTE } from "../middleware/auth.js";
import { ApiToken } from "../models/ApiToken.js";
import { SecurityEvent } from "../models/SecurityEvent.js";
import { User } from "../models/User.js";
import { cache, KEY_PREFIX } from "../services/cache.js";
import {
  createToken,
  generateTokenSecret,
  hashToken,
  listTokens,
  revokeToken,
  sameHash,
  touchToken,
} from "../services/apiTokens.js";
import * as mail from "../services/mailService.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const oid = () => new mongoose.Types.ObjectId();
const ME = "507f1f77bcf86cd799439011";

afterEach(() => vi.restoreAllMocks());

function chain(value: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["sort", "limit", "select"]) q[m] = vi.fn(() => q);
  q.lean = () => Promise.resolve(value);
  return q;
}

/** A stored token for `secret`, as the database would return it. */
function stored(secret: string, over: Record<string, unknown> = {}) {
  return {
    _id: oid(),
    user: new mongoose.Types.ObjectId(ME),
    name: "script",
    tokenHash: hashToken(secret),
    prefix: secret.slice(0, 8),
    scopes: ["read:profile", "read:posts"],
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    lastUsedAt: null,
    createdAt: new Date(),
    ...over,
  };
}

/** Runs requireAuth for a request and says how it ended: no error, or the error's status. */
async function authenticate(secret: string, method: string, routePath: string) {
  const req = {
    headers: { authorization: `Bearer ${secret}` },
    method,
    baseUrl: "/api",
    route: { path: routePath },
  } as unknown as Request;
  const error = await new Promise<{ status?: number } | undefined>((resolve) => {
    requireAuth(req, {} as Response, (err?: unknown) => resolve(err as { status?: number }));
  });
  return { req, status: error ? (error.status ?? 500) : 200 };
}

describe("token secrets", () => {
  it("are cmn_ plus 256 random bits, and differ every time", () => {
    const a = generateTokenSecret();
    const b = generateTokenSecret();
    expect(a.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(a.slice(TOKEN_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("are stored only as a SHA-256 hash", () => {
    const hash = hashToken("cmn_example");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("example");
    expect(sameHash(hash, hashToken("cmn_example"))).toBe(true);
    expect(sameHash(hash, hashToken("cmn_other"))).toBe(false);
    expect(sameHash(hash, "short")).toBe(false);
  });
});

describe("creating, listing and revoking", () => {
  const input = createApiTokenSchema.parse({
    name: "  backup script ",
    scopes: ["read:posts", "read:posts"],
    expiresInDays: 30,
  });

  it("validates the request", () => {
    expect(input).toEqual({ name: "backup script", scopes: ["read:posts"], expiresInDays: 30 });
    expect(createApiTokenSchema.safeParse({ ...input, scopes: [] }).success).toBe(false);
    expect(createApiTokenSchema.safeParse({ ...input, scopes: ["write:posts"] }).success).toBe(
      false,
    );
    expect(createApiTokenSchema.safeParse({ ...input, expiresInDays: 9999 }).success).toBe(false);
    expect(createApiTokenSchema.safeParse({ ...input, name: " " }).success).toBe(false);
  });

  it("shows the secret once and stores only its hash", async () => {
    vi.spyOn(ApiToken, "countDocuments").mockResolvedValue(0 as never);
    const create = vi.spyOn(ApiToken, "create").mockImplementation((async (doc: {
      expiresAt: Date;
    }) => ({
      toObject: () => ({ ...stored("x"), ...doc, _id: oid(), createdAt: new Date() }),
      expiresAt: doc.expiresAt,
    })) as never);
    vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(User, "findById").mockReturnValue(
      chain({ email: "a@example.com", username: "ana" }) as never,
    );
    vi.spyOn(mail, "sendMail").mockResolvedValue();

    const now = new Date("2026-12-20T00:00:00Z");
    const made = await createToken(ME, input, undefined, now);

    expect(made.token.startsWith(TOKEN_PREFIX)).toBe(true);
    const saved = create.mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(saved.tokenHash).toBe(hashToken(made.token));
    expect(JSON.stringify(saved)).not.toContain(made.token);
    expect(saved.expiresAt).toEqual(new Date("2027-01-19T00:00:00Z"));
    expect(made.prefix).toBe(made.token.slice(0, 8));
    expect(SecurityEvent.insertMany).toHaveBeenCalled();
  });

  it("refuses a sixth active token", async () => {
    vi.spyOn(ApiToken, "countDocuments").mockResolvedValue(MAX_ACTIVE_TOKENS as never);
    const create = vi.spyOn(ApiToken, "create");
    await expect(createToken(ME, input)).rejects.toMatchObject({ status: 400 });
    expect(create).not.toHaveBeenCalled();
  });

  it("lists working tokens without any secret", async () => {
    const row = stored("cmn_secretvalue");
    const find = vi.spyOn(ApiToken, "find").mockReturnValue(chain([row]) as never);
    const items = await listTokens(ME);
    expect(JSON.stringify(items)).not.toContain("secretvalue");
    expect(JSON.stringify(items)).not.toContain(row.tokenHash);
    const filter = find.mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(filter.revokedAt).toBeNull();
  });

  it("revokes only the owner's token, and says nothing about other people's", async () => {
    vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    const update = vi
      .spyOn(ApiToken, "updateOne")
      .mockResolvedValueOnce({ matchedCount: 1 } as never)
      .mockResolvedValueOnce({ matchedCount: 0 } as never);
    await expect(revokeToken(ME, oid().toString())).resolves.toBeUndefined();
    expect(update.mock.calls[0]![0]).toMatchObject({ user: expect.anything(), revokedAt: null });
    await expect(revokeToken(ME, oid().toString())).rejects.toMatchObject({ status: 404 });
    await expect(revokeToken(ME, "not-an-id")).rejects.toMatchObject({ status: 404 });
  });

  it("writes the last-use time at most once an hour, and a security line only when it did", async () => {
    vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    const update = vi
      .spyOn(ApiToken, "updateOne")
      .mockResolvedValueOnce({ modifiedCount: 1 } as never)
      .mockResolvedValueOnce({ modifiedCount: 0 } as never);
    const now = new Date("2026-12-20T10:00:00Z");
    await touchToken(oid(), ME, now);
    await touchToken(oid(), ME, now);
    const filter = update.mock.calls[0]![0] as unknown as { $or: unknown[] };
    expect(filter.$or).toContainEqual({ lastUsedAt: { $lt: new Date("2026-12-20T09:00:00Z") } });
    expect(SecurityEvent.insertMany).toHaveBeenCalledTimes(1);
  });
});

describe("signing in with a token", () => {
  function setup(row: ReturnType<typeof stored> | null) {
    mockUser({ role: "user", banned: false });
    vi.spyOn(ApiToken, "findOne").mockReturnValue(chain(row) as never);
    vi.spyOn(ApiToken, "updateOne").mockResolvedValue({ modifiedCount: 0 } as never);
  }

  it("lets a valid token read a route its scope allows", async () => {
    const secret = generateTokenSecret();
    setup(stored(secret));
    const { req, status } = await authenticate(secret, "GET", "/users/:username/posts");
    expect(status).toBe(200);
    expect(req.userId).toBe(ME);
    expect(req.authKind).toBe("token");
    expect(req.tokenScopes).toEqual(["read:profile", "read:posts"]);
  });

  it("looks the token up by its hash, never by the secret", async () => {
    const secret = generateTokenSecret();
    setup(stored(secret));
    await authenticate(secret, "GET", "/users/me");
    expect(ApiToken.findOne).toHaveBeenCalledWith({ tokenHash: hashToken(secret) });
  });

  it("answers 401 for an unknown, revoked or expired token", async () => {
    const secret = generateTokenSecret();
    setup(null);
    expect((await authenticate(secret, "GET", "/users/me")).status).toBe(401);
    setup(stored(secret, { revokedAt: new Date() }));
    expect((await authenticate(secret, "GET", "/users/me")).status).toBe(401);
    setup(stored(secret, { expiresAt: new Date(Date.now() - 1000) }));
    expect((await authenticate(secret, "GET", "/users/me")).status).toBe(401);
  });

  it("answers 403 when the scope is missing", async () => {
    const secret = generateTokenSecret();
    setup(stored(secret, { scopes: ["read:posts"] }));
    expect((await authenticate(secret, "GET", "/users/me")).status).toBe(403);
    expect((await authenticate(secret, "GET", "/posts/:id")).status).toBe(200);
  });

  it("answers 403 on every route outside the allow-list, even with every scope", async () => {
    const secret = generateTokenSecret();
    setup(stored(secret));
    const outside: [string, string][] = [
      ["POST", "/posts"],
      ["DELETE", "/posts/:id"],
      ["POST", "/users/:username/follow"],
      ["GET", "/messages"],
      ["GET", "/notifications"],
      ["GET", "/billing"],
      ["GET", "/users/me/export"],
      ["GET", "/users/me/tokens"],
      ["POST", "/users/me/tokens"],
      ["GET", "/admin/errors"],
      ["POST", "/admin/users/:id/ban"],
    ];
    for (const [method, path] of outside) {
      expect((await authenticate(secret, method, path)).status, `${method} ${path}`).toBe(403);
    }
  });

  it("stops a suspended account's tokens at once", async () => {
    const secret = generateTokenSecret();
    setup(stored(secret));
    mockUser({ role: "user", banned: true });
    expect((await authenticate(secret, "GET", "/users/me")).status).toBe(403);
  });

  it("limits each token's requests per minute", async () => {
    const secret = generateTokenSecret();
    const row = stored(secret);
    setup(row);
    await cache.set(`${KEY_PREFIX}token-rate:${row._id}`, TOKEN_REQUESTS_PER_MINUTE, 60);
    // The in-memory counter starts from what is stored, so push it past the limit directly.
    let last = 200;
    for (let i = 0; i < TOKEN_REQUESTS_PER_MINUTE + 2 && last === 200; i++) {
      last = (await authenticate(secret, "GET", "/users/me")).status;
    }
    expect(last).toBe(429);
  });

  it("still accepts a normal session token", async () => {
    const { req, status } = await authenticate(signAccessToken(ME), "POST", "/posts");
    expect(status).toBe(200);
    expect(req.authKind).toBe("session");
  });
});

describe("over HTTP", () => {
  it("rejects a token on write, admin and token-management routes", async () => {
    const secret = generateTokenSecret();
    mockUser({ role: "admin", banned: false });
    vi.spyOn(ApiToken, "findOne").mockReturnValue(chain(stored(secret)) as never);
    vi.spyOn(ApiToken, "updateOne").mockResolvedValue({ modifiedCount: 0 } as never);
    const auth = { Authorization: `Bearer ${secret}` };

    expect((await request(app).post("/api/posts").set(auth).send({ content: "hi" })).status).toBe(
      403,
    );
    expect((await request(app).get("/api/admin/errors").set(auth)).status).toBe(403);
    expect((await request(app).get("/api/users/me/tokens").set(auth)).status).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/users/me/tokens")
          .set(auth)
          .send({ name: "x", scopes: ["read:posts"], expiresInDays: 7 })
      ).status,
    ).toBe(403);
  });

  it("needs a session to create a token, and never caches the answer", async () => {
    expect((await request(app).post("/api/users/me/tokens").send({})).status).toBe(401);
    vi.spyOn(ApiToken, "countDocuments").mockResolvedValue(0 as never);
    vi.spyOn(ApiToken, "create").mockImplementation((async (doc: { expiresAt: Date }) => ({
      toObject: () => ({ ...stored("x"), ...doc, _id: oid(), createdAt: new Date() }),
      expiresAt: doc.expiresAt,
    })) as never);
    vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(User, "findById").mockReturnValue(
      chain({ email: "a@example.com", username: "ana", role: "user", banned: false }) as never,
    );
    vi.spyOn(mail, "sendMail").mockResolvedValue();

    const res = await request(app)
      .post("/api/users/me/tokens")
      .set("Authorization", `Bearer ${signAccessToken(ME)}`)
      .send({ name: "ci", scopes: ["read:profile"], expiresInDays: 7 });
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^cmn_/);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
