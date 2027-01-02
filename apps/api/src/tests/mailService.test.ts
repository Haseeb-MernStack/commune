import { afterEach, describe, expect, it, vi } from "vitest";

// The provider key must exist before the config module is first imported.
vi.hoisted(() => {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_FROM = "Commune <hello@example.com>";
});

import { logger } from "../config/logger.js";
import { sendMail } from "../services/mailService.js";
import { runInBackground } from "../utils/background.js";

const mail = { to: "sam@example.com", subject: "Hi", text: "plain", html: "<p>html</p>" };

const answer = (status: number, body: unknown = "") => ({
  ok: status < 400,
  status,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});

/** Runs `sendMail` with the waits between the tries skipped. Gives back what it threw, or null. */
async function send(fetchMock: ReturnType<typeof vi.fn>): Promise<Error | null> {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  const result = sendMail(mail).then(
    () => null,
    (err: Error) => err,
  );
  await vi.runAllTimersAsync();
  return result;
}

const keys = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map(
    ([, init]) => (init as { headers: Record<string, string> }).headers["Idempotency-Key"],
  );

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("sendMail with Resend configured", () => {
  it("posts the message to the Resend API with the bearer key", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);
    await sendMail(mail);

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer re_test_key");
    expect(JSON.parse(init.body)).toEqual({
      from: "Commune <hello@example.com>",
      to: ["sam@example.com"],
      subject: "Hi",
      text: "plain",
      html: "<p>html</p>",
    });
  });

  it("throws when the provider rejects the message", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: false, status: 403, text: async () => "domain not verified" }),
    );
    await expect(sendMail(mail)).rejects.toThrow(/403/);
  });

  it.each([
    ["a 503", () => Promise.resolve(answer(503))],
    ["a 429", () => Promise.resolve(answer(429, { name: "rate_limit_exceeded" }))],
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    [
      "a first try that is still being handled",
      () => Promise.resolve(answer(409, { name: "concurrent_idempotent_requests" })),
    ],
    [
      "an answer that breaks off",
      () =>
        Promise.resolve({
          ...answer(409),
          text: () => Promise.reject(new TypeError("terminated")),
        }),
    ],
  ])("tries again after %s, with the key that lets the provider send it once", async (_, first) => {
    const fetchMock = vi.fn().mockImplementationOnce(first).mockResolvedValue(answer(200));
    expect(await send(fetchMock)).toBeNull();
    const used = keys(fetchMock);
    expect(used).toHaveLength(2);
    expect(used[0]).toMatch(/^[\w-]{16,256}$/);
    expect(used[1]).toBe(used[0]);
  });

  it("gives each email its own key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(200));
    await send(fetchMock);
    await send(fetchMock);
    expect(new Set(keys(fetchMock)).size).toBe(2);
  });

  it("gives up after the third try", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(503));
    expect(String(await send(fetchMock))).toMatch(/503/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([400, 403, 409, 422])("does not try again after a %i", async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(answer(status, { name: "validation_error" }));
    expect(String(await send(fetchMock))).toMatch(new RegExp(`${status} validation_error`));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops waiting for a provider that does not answer", async () => {
    // Each try gets a signal that is already over, as it is after the time limit.
    const limit = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => AbortSignal.abort(new DOMException("too late", "TimeoutError")));
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      init.signal?.aborted ? Promise.reject(init.signal.reason) : Promise.resolve(answer(200)),
    );
    expect(String(await send(fetchMock))).toMatch(/TimeoutError/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(limit).toHaveBeenCalledWith(5_000);
  });

  it("keeps the address and the content out of the log when it fails", async () => {
    const lines: unknown[] = [];
    vi.spyOn(logger, "warn").mockImplementation((...args: unknown[]) => void lines.push(args));
    const fetchMock = vi.fn().mockResolvedValue(
      answer(403, {
        name: "validation_error",
        message: `You can only send testing emails to your own address, not ${mail.to}: ${mail.text}`,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    runInBackground(() => sendMail(mail), "test email");
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(JSON.stringify(lines)).toContain("403 validation_error");
    expect(JSON.stringify(lines)).not.toContain(mail.to);
    expect(JSON.stringify(lines)).not.toContain(mail.text);
  });
});
