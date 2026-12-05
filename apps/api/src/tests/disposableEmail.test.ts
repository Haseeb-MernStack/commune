import { afterEach, describe, expect, it, vi } from "vitest";
import { checkDisposableEmail, isDisposableEmail } from "../services/disposableEmail.js";

afterEach(() => {
  vi.restoreAllMocks();
});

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
    expect(isDisposableEmail("alias@33mail.com")).toBe(false);
    expect(isDisposableEmail("alias@burnermail.io")).toBe(false);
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

describe("checkDisposableEmail", () => {
  it("skips external calls when the local list matches or the domain is allow-listed", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect(await checkDisposableEmail("test@mailinator.com", { apiKey: "sr_test" })).toBe(true);
    expect(
      await checkDisposableEmail("test@mailinator.com", {
        allowList: ["mailinator.com"],
        apiKey: "sr_test",
      }),
    ).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("uses the optional SeeReal check when an API key is provided", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ is_disposable: true, action: "block" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ is_disposable: false, action: "allow" }), { status: 200 }),
      );

    expect(await checkDisposableEmail("user@fresh-burner.test", { apiKey: "sr_test" })).toBe(true);
    expect(await checkDisposableEmail("user@company.example", { apiKey: "sr_test" })).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("fails open when the external API errors or times out", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("upstream error", { status: 503 }))
      .mockRejectedValueOnce(new Error("timeout"));

    expect(await checkDisposableEmail("user@unknown.example", { apiKey: "sr_test" })).toBe(false);
    expect(await checkDisposableEmail("user@unknown.example", { apiKey: "sr_test" })).toBe(false);
  });
});
