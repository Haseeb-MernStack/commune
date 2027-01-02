import { afterEach, describe, expect, it, vi } from "vitest";

// A known guest: api.ts then does not start a session restore request when it is loaded.
vi.hoisted(() => localStorage.setItem("commune_session", "0"));
import { api, setAccessToken } from "./api";

afterEach(() => {
  setAccessToken(null);
  vi.unstubAllGlobals();
});

function stubFetch() {
  const fetchMock = vi.fn(async (_url: string, _init?: { headers?: Record<string, string> }) =>
    Response.json({ ok: true }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("api() anonymous requests", () => {
  it("sends the sign-in header by default", async () => {
    setAccessToken("token-1");
    const fetchMock = stubFetch();
    await api("/me/counts");
    expect(fetchMock.mock.calls[0]?.[1]?.headers?.Authorization).toBe("Bearer token-1");
  });

  it("leaves the sign-in header out when anonymous, so the CDN may answer", async () => {
    setAccessToken("token-1");
    const fetchMock = stubFetch();
    await api("/news?topic=top", { anonymous: true });
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Authorization");
  });
});
