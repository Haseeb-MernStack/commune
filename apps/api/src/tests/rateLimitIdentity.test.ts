import { describe, expect, it } from "vitest";
import { accountKey, requestIdentity } from "../middleware/rateLimit.js";
import { signAccessToken } from "../utils/tokens.js";

const req = (authorization: string | undefined, ip = "203.0.113.7") => ({
  headers: authorization ? { authorization } : {},
  ip,
});

describe("requestIdentity", () => {
  it("counts a signed-in request against the account, not the address", () => {
    const token = signAccessToken("user-1");
    const a = requestIdentity(req(`Bearer ${token}`, "203.0.113.7"));
    const b = requestIdentity(req(`Bearer ${token}`, "198.51.100.9"));
    expect(a).toEqual({ key: "user:user-1", signedIn: true });
    expect(b.key).toBe(a.key);
  });

  it("gives two accounts behind one address separate allowances", () => {
    const one = requestIdentity(req(`Bearer ${signAccessToken("user-1")}`));
    const two = requestIdentity(req(`Bearer ${signAccessToken("user-2")}`));
    expect(one.key).not.toBe(two.key);
  });

  it("counts a visitor against the address", () => {
    expect(requestIdentity(req(undefined))).toEqual({ key: "ip:203.0.113.7", signedIn: false });
  });

  it("treats a forged or malformed token as a visitor", () => {
    expect(requestIdentity(req("Bearer not-a-real-token")).signedIn).toBe(false);
    expect(requestIdentity(req("Basic abc")).signedIn).toBe(false);
  });
});

describe("accountKey", () => {
  const authed = (userId: string, ip = "203.0.113.7") => ({ headers: {}, ip, userId });

  it("counts a request behind requireAuth against the account", () => {
    expect(accountKey(authed("user-1"))).toBe("user:user-1");
  });

  it("gives two accounts behind one address separate allowances", () => {
    expect(accountKey(authed("user-1"))).not.toBe(accountKey(authed("user-2")));
  });

  it("keeps one account's count when its address changes", () => {
    expect(accountKey(authed("user-1", "198.51.100.9"))).toBe(accountKey(authed("user-1")));
  });

  it("falls back to the request identity when no account is attached", () => {
    expect(accountKey(req(undefined))).toBe("ip:203.0.113.7");
    expect(accountKey(req(`Bearer ${signAccessToken("user-3")}`))).toBe("user:user-3");
  });
});
