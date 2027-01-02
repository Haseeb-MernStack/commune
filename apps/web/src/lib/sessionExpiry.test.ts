import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A signed-in request answered 401 tries to renew the session once. Only a refresh that the
 * server itself refuses (401/403) means the session is over; an unreachable server or a server
 * error must not sign anyone out.
 */
async function loadApi(refresh: () => Promise<Response>) {
  vi.resetModules();
  // A known guest at load time, so the module does not start its own session restore.
  localStorage.setItem("commune_session", "0");
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      String(url).endsWith("/auth/refresh")
        ? refresh()
        : Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 401 })),
    ),
  );
  const api = await import("./api");
  api.setAccessToken("expired-access-token");
  const expired = vi.fn();
  api.onSessionExpired(expired);
  return { api, expired };
}

describe("session expiry (#435)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("signs out when the server refuses to renew the session", async () => {
    const { api, expired } = await loadApi(() =>
      Promise.resolve(new Response("{}", { status: 401 })),
    );
    await expect(api.api("/posts")).rejects.toBeTruthy();
    expect(expired).toHaveBeenCalledTimes(1);
    expect(api.getAccessToken()).toBeNull();
  });

  it("keeps the session when the server cannot be reached", async () => {
    const { api, expired } = await loadApi(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(api.api("/posts")).rejects.toBeTruthy();
    expect(expired).not.toHaveBeenCalled();
  });

  it("keeps the session when the refresh fails on the server's side", async () => {
    const { api, expired } = await loadApi(() =>
      Promise.resolve(new Response("{}", { status: 503 })),
    );
    await expect(api.api("/posts")).rejects.toBeTruthy();
    expect(expired).not.toHaveBeenCalled();
  });
});
