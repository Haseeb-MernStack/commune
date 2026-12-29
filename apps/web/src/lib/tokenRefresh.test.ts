import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** An unsigned JWT-shaped token: the client only reads `iat` and `exp`. */
function token(name: string, iat: number, lifetimeSeconds: number): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: name, iat, exp: iat + lifetimeSeconds })}.sig`;
}

const LIFETIME = 15 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Loads the API module with a server that accepts only the newest access token, so a request
 * sent with an expired one comes back 401. Returns the fetch mock to count the calls.
 */
async function loadApi(firstToken: string) {
  vi.resetModules();
  // A known guest at load time, so the module does not start its own session restore.
  localStorage.setItem("commune_session", "0");
  let current = firstToken;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/auth/refresh")) {
      current = token("renewed", nowSeconds(), LIFETIME);
      return new Response(JSON.stringify({ accessToken: current, user: {} }), { status: 200 });
    }
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return auth === `Bearer ${current}`
      ? new Response(JSON.stringify({ ok: true }), { status: 200 })
      : new Response(JSON.stringify({ error: "expired" }), { status: 401 });
  });
  vi.stubGlobal("fetch", fetchMock);
  const api = await import("./api");
  api.setAccessToken(firstToken);
  const paths = () => fetchMock.mock.calls.map(([url]) => String(url).replace(/^.*\/api/, ""));
  const statuses = () =>
    Promise.all(fetchMock.mock.results.map(async (r) => ((await r.value) as Response).status));
  return { api, paths, statuses };
}

describe("refreshing the access token before it expires (#1278)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renews an expired token before the request, so no 401 comes back", async () => {
    const { api, paths, statuses } = await loadApi(token("first", nowSeconds(), LIFETIME));
    vi.setSystemTime(Date.now() + (LIFETIME + 60) * 1000);

    await expect(api.api("/posts")).resolves.toEqual({ ok: true });

    expect(paths()).toEqual(["/auth/refresh", "/posts"]);
    expect(await statuses()).not.toContain(401);
  });

  it("renews a token that is about to expire, once for parallel requests", async () => {
    const { api, paths } = await loadApi(token("first", nowSeconds(), LIFETIME));
    vi.setSystemTime(Date.now() + (LIFETIME - 10) * 1000);

    await Promise.all([api.api("/posts"), api.api("/notifications"), api.api("/me")]);

    expect(paths().filter((p) => p === "/auth/refresh")).toHaveLength(1);
    expect(paths()[0]).toBe("/auth/refresh");
  });

  it("does not refresh while the token is still fresh", async () => {
    const { api, paths } = await loadApi(token("first", nowSeconds(), LIFETIME));
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);

    await api.api("/posts");

    expect(paths()).toEqual(["/posts"]);
  });

  it("goes by the token's lifetime, not by a device clock that is off", async () => {
    // The device clock is an hour ahead of the server that signed the token.
    const { api, paths } = await loadApi(token("first", nowSeconds() - 3600, LIFETIME));

    await api.api("/posts");

    expect(paths()).toEqual(["/posts"]);
  });

  it("sends a keepalive request at once, without waiting for a refresh", async () => {
    const { api, paths } = await loadApi(token("first", nowSeconds(), LIFETIME));
    vi.setSystemTime(Date.now() + (LIFETIME - 10) * 1000);

    const sent = api.api("/posts/1", { method: "DELETE", keepalive: true });

    // fetch is called synchronously by the time api() first awaits.
    expect(paths()).toEqual(["/posts/1"]);
    await sent;
  });

  it("leaves public reads alone", async () => {
    const { api, paths } = await loadApi(token("first", nowSeconds(), LIFETIME));
    vi.setSystemTime(Date.now() + (LIFETIME + 60) * 1000);

    await api.api("/public/posts", { anonymous: true }).catch(() => undefined);

    expect(paths()).toEqual(["/public/posts"]);
  });
});

describe("tokenLifetimeMs", () => {
  it("reads the lifetime from iat and exp", async () => {
    const { tokenLifetimeMs } = await import("./api");
    expect(tokenLifetimeMs(token("x", 1000, 900))).toBe(900_000);
  });

  it("returns null for a token it cannot read", async () => {
    const { tokenLifetimeMs } = await import("./api");
    expect(tokenLifetimeMs("expired-access-token")).toBeNull();
    expect(tokenLifetimeMs("a.%%%.c")).toBeNull();
    expect(tokenLifetimeMs(`a.${btoa(JSON.stringify({ exp: 5 }))}.c`)).toBeNull();
  });
});
