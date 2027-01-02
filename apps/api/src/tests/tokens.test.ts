import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../config/env.js";
import {
  generateRefreshToken,
  hashToken,
  signAccessToken,
  verifyAccessToken,
} from "../utils/tokens.js";

const SECRET = env.JWT_ACCESS_SECRET;
const NOW = Date.parse("2030-01-10T12:00:00Z");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("signAccessToken and verifyAccessToken", () => {
  it("returns the user id after a round trip", () => {
    expect(verifyAccessToken(signAccessToken("user-123"))).toBe("user-123");
  });

  it("makes a three-part signed token with the user id as the subject, using HS256", () => {
    const token = signAccessToken("user-123");
    expect(token.split(".")).toHaveLength(3);
    const decoded = jwt.decode(token, { complete: true });
    expect(decoded?.header.alg).toBe("HS256");
    expect(decoded?.payload).toMatchObject({ sub: "user-123" });
  });

  it("gives different users different tokens", () => {
    expect(signAccessToken("user-a")).not.toBe(signAccessToken("user-b"));
    expect(verifyAccessToken(signAccessToken("user-b"))).toBe("user-b");
  });

  it("rejects a token signed with another secret", () => {
    const forged = jwt.sign({ sub: "user-123" }, "another-secret-another-secret-123456", {
      algorithm: "HS256",
      expiresIn: "15m",
    });
    expect(() => verifyAccessToken(forged)).toThrow(/invalid signature/);
  });

  it("rejects a token whose payload was changed after signing", () => {
    const [header, , signature] = signAccessToken("user-123").split(".");
    const payload = Buffer.from(JSON.stringify({ sub: "admin-1", exp: 4102444800 })).toString(
      "base64url",
    );
    expect(() => verifyAccessToken(`${header}.${payload}.${signature}`)).toThrow(
      /invalid signature/,
    );
  });

  it("rejects an unsigned token (alg none)", () => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${enc({ alg: "none", typ: "JWT" })}.${enc({ sub: "user-123" })}.`;
    expect(() => verifyAccessToken(unsigned)).toThrow();
  });

  it("rejects a token signed with the right secret but another algorithm", () => {
    const hs512 = jwt.sign({ sub: "user-123" }, SECRET, { algorithm: "HS512", expiresIn: "15m" });
    expect(() => verifyAccessToken(hs512)).toThrow(/invalid algorithm/);
  });

  it("rejects malformed tokens", () => {
    for (const bad of ["", "not-a-token", "a.b", "a.b.c", "....", "Bearer abc.def.ghi"]) {
      expect(() => verifyAccessToken(bad)).toThrow();
    }
  });

  it("rejects a valid token with a character cut off the end", () => {
    const token = signAccessToken("user-123");
    expect(() => verifyAccessToken(token.slice(0, -2))).toThrow();
  });

  it("rejects a signed token that has no subject", () => {
    const noSub = jwt.sign({ userId: "user-123" }, SECRET, {
      algorithm: "HS256",
      expiresIn: "15m",
    });
    expect(() => verifyAccessToken(noSub)).toThrow("Invalid token payload");
  });

  it("rejects a signed token whose subject is not a string", () => {
    const numeric = jwt.sign({ sub: 42 }, SECRET, { algorithm: "HS256", expiresIn: "15m" });
    expect(() => verifyAccessToken(numeric)).toThrow("Invalid token payload");
  });

  it("rejects a token that is a signed plain string, not an object", () => {
    const text = jwt.sign("user-123", SECRET, { algorithm: "HS256" });
    expect(() => verifyAccessToken(text)).toThrow("Invalid token payload");
  });

  describe("expiry (fake clock)", () => {
    it("accepts a token until its expiry second, then rejects it as expired", () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const token = signAccessToken("user-123");
      const { iat, exp } = jwt.decode(token) as { iat: number; exp: number };

      expect(iat).toBe(NOW / 1000);
      expect(exp).toBeGreaterThan(iat);

      // One second before expiry: still valid.
      vi.setSystemTime(exp * 1000 - 1000);
      expect(verifyAccessToken(token)).toBe("user-123");

      // Within the last second: still valid (the check works in whole seconds).
      vi.setSystemTime(exp * 1000 - 1);
      expect(verifyAccessToken(token)).toBe("user-123");

      // At the expiry second: expired.
      vi.setSystemTime(exp * 1000);
      expect(() => verifyAccessToken(token)).toThrow(/jwt expired/);

      // Long after: expired.
      vi.setSystemTime(exp * 1000 + 24 * 60 * 60 * 1000);
      expect(() => verifyAccessToken(token)).toThrow(/jwt expired/);
    });

    it("lasts as long as ACCESS_TOKEN_TTL says", () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const ttl = env.ACCESS_TOKEN_TTL as jwt.SignOptions["expiresIn"];
      const ours = jwt.decode(signAccessToken("user-123")) as { iat: number; exp: number };
      const reference = jwt.decode(jwt.sign({}, SECRET, { expiresIn: ttl })) as {
        iat: number;
        exp: number;
      };
      expect(ours.exp - ours.iat).toBe(reference.exp - reference.iat);
    });

    it("rejects a token that was already expired when it was made", () => {
      const expired = jwt.sign(
        { sub: "user-123", exp: Math.floor(Date.now() / 1000) - 60 },
        SECRET,
        {
          algorithm: "HS256",
        },
      );
      expect(() => verifyAccessToken(expired)).toThrow(/jwt expired/);
    });

    it("rejects a token that is not valid yet (nbf in the future)", () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const early = jwt.sign({ sub: "user-123" }, SECRET, {
        algorithm: "HS256",
        expiresIn: "1h",
        notBefore: "10m",
      });
      expect(() => verifyAccessToken(early)).toThrow(/jwt not active/);
      vi.setSystemTime(NOW + 10 * 60 * 1000);
      expect(verifyAccessToken(early)).toBe("user-123");
    });
  });
});

describe("hashToken", () => {
  it("returns the same hash for the same input", () => {
    expect(hashToken("refresh-token")).toBe(hashToken("refresh-token"));
  });

  it("returns different hashes for different inputs", () => {
    expect(hashToken("refresh-token-a")).not.toBe(hashToken("refresh-token-b"));
  });

  it("is case sensitive and sensitive to a single extra character", () => {
    expect(hashToken("Token")).not.toBe(hashToken("token"));
    expect(hashToken("token")).not.toBe(hashToken("token "));
  });

  it("does not return the input", () => {
    const input = "super-secret-token";
    const hash = hashToken(input);
    expect(hash).not.toBe(input);
    expect(hash).not.toContain(input);
  });

  it("returns 64 lowercase hex characters (SHA-256) whatever the input length", () => {
    for (const input of ["", "a", "x".repeat(10_000)]) {
      expect(hashToken(input)).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("matches known SHA-256 values", () => {
    expect(hashToken("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(hashToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("hashes text as UTF-8", () => {
    expect(hashToken("é")).toBe(
      crypto.createHash("sha256").update(Buffer.from("é", "utf8")).digest("hex"),
    );
  });
});

describe("generateRefreshToken", () => {
  it("returns a 96-character hex token and the hash of that token", () => {
    const { token, hash } = generateRefreshToken();
    expect(token).toMatch(/^[0-9a-f]{96}$/);
    expect(hash).toBe(hashToken(token));
    expect(hash).not.toBe(token);
  });

  it("uses 48 random bytes, so the token is the hex of those bytes", () => {
    const bytes = Buffer.alloc(48, 0xab);
    const spy = vi.spyOn(crypto, "randomBytes").mockImplementation((() => bytes) as never);
    const { token, hash } = generateRefreshToken();
    expect(spy).toHaveBeenCalledWith(48);
    expect(token).toBe("ab".repeat(48));
    expect(hash).toBe(hashToken("ab".repeat(48)));
  });

  it("gives a different token and hash for different random bytes", () => {
    vi.spyOn(crypto, "randomBytes")
      .mockReturnValueOnce(Buffer.alloc(48, 1) as never)
      .mockReturnValueOnce(Buffer.alloc(48, 2) as never);
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).not.toBe(b.hash);
  });
});
