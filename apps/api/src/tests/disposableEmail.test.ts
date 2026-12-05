import { describe, expect, it } from "vitest";
import { isDisposableEmail } from "../services/disposableEmail.js";

describe("isDisposableEmail", () => {
  it("flags known disposable domains", () => {
    expect(isDisposableEmail("test@mailinator.com")).toBe(true);
    expect(isDisposableEmail("user@guerrillamail.com")).toBe(true);
    expect(isDisposableEmail("user@yopmail.com")).toBe(true);
  });

  it("allows normal domains and privacy relays", () => {
    expect(isDisposableEmail("sam@gmail.com")).toBe(false);
    expect(isDisposableEmail("sam@example.com")).toBe(false);
    expect(isDisposableEmail("abc@privaterelay.appleid.com")).toBe(false);
    expect(isDisposableEmail("user@notmailinator.com")).toBe(false);
  });

  it("is not fooled by uppercase letters, +tags, trailing dots or subdomains", () => {
    expect(isDisposableEmail("User@MAILINATOR.COM")).toBe(true);
    expect(isDisposableEmail("alice+signup@tempmail.com")).toBe(true);
    expect(isDisposableEmail("user@yopmail.com.")).toBe(true);
    expect(isDisposableEmail("foo@sub.mailinator.com")).toBe(true);
    expect(isDisposableEmail("foo@a.b.yopmail.com")).toBe(true);
  });

  it("respects the domain allow-list", () => {
    expect(isDisposableEmail("user@mailinator.com", ["mailinator.com"])).toBe(false);
    expect(isDisposableEmail("user@sub.mailinator.com", ["MAILINATOR.COM"])).toBe(false);
    expect(isDisposableEmail("user@yopmail.com", ["mailinator.com"])).toBe(true);
  });
});

describe("isDisposableEmail: privacy and robustness", () => {
  it("keeps forwarding and privacy relays usable", () => {
    expect(isDisposableEmail("a@privaterelay.appleid.com")).toBe(false);
    expect(isDisposableEmail("a@duck.com")).toBe(false);
    expect(isDisposableEmail("a@33mail.com")).toBe(false);
  });

  it("handles malformed and very long input quickly", () => {
    expect(isDisposableEmail("no-at-sign")).toBe(false);
    expect(isDisposableEmail("@mailinator.com")).toBe(false);
    expect(isDisposableEmail("user@")).toBe(false);
    const started = Date.now();
    expect(isDisposableEmail(`user@${"a.".repeat(50_000)}`)).toBe(false);
    expect(isDisposableEmail(`user@mailinator.com${".".repeat(50_000)}`)).toBe(true);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
