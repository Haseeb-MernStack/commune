import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@commune/shared";

const h = vi.hoisted(() => ({
  stopRealtime: vi.fn(),
  bootUser: null as unknown,
  expired: null as null | (() => void),
}));

vi.mock("./realtime", () => ({ stopRealtime: h.stopRealtime }));
vi.mock("./push", () => ({ releasePushOnLogout: vi.fn(() => Promise.resolve()) }));
vi.mock("./api", () => ({
  api: vi.fn(() => Promise.resolve()),
  bootSession: vi.fn(() =>
    Promise.resolve(h.bootUser ? { user: h.bootUser, accessToken: "t" } : null),
  ),
  readSessionHint: vi.fn(() => "1"),
  setAccessToken: vi.fn(),
  writeSessionHint: vi.fn(),
  onSessionExpired: vi.fn((listener: () => void) => {
    h.expired = listener;
    return () => undefined;
  }),
}));

const { resetClientState, isAccountKey } = await import("./clientState");
const { AuthProvider, useAuth } = await import("../store/auth");

const alice = { id: "u-alice", username: "alice" } as PublicUser;
const bob = { id: "u-bob", username: "bob" } as PublicUser;

describe("resetClientState (#435)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    h.stopRealtime.mockClear();
  });

  it("empties the query cache, removes the account's keys and keeps device preferences", () => {
    const qc = new QueryClient();
    qc.setQueryData(["feed", "all"], { pages: [] });
    localStorage.setItem("commune_user", JSON.stringify(alice));
    localStorage.setItem("commune:recent-searches:u-alice", '["cats"]');
    localStorage.setItem("commune:draft:u-alice", "a half-written post");
    sessionStorage.setItem("commune:recent-searches:u-alice", '["dogs"]');
    const preferences = {
      commune_theme: "dark",
      commune_text_size: "large",
      "commune-consent": "essential",
      "commune.sound": "{}",
      "commune:feed-tab": "following",
    };
    for (const [k, v] of Object.entries(preferences)) localStorage.setItem(k, v);

    resetClientState(qc);

    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(localStorage.getItem("commune_user")).toBeNull();
    expect(localStorage.getItem("commune:recent-searches:u-alice")).toBeNull();
    expect(sessionStorage.getItem("commune:recent-searches:u-alice")).toBeNull();
    expect(localStorage.getItem("commune:draft:u-alice")).toBeNull();
    for (const [k, v] of Object.entries(preferences)) expect(localStorage.getItem(k)).toBe(v);
    expect(h.stopRealtime).toHaveBeenCalledTimes(1);
  });

  it("knows which keys belong to an account", () => {
    expect(isAccountKey("commune_user")).toBe(true);
    expect(isAccountKey("commune:recent-searches:anyone")).toBe(true);
    expect(isAccountKey("commune:draft:anyone")).toBe(true);
    expect(isAccountKey("commune_theme")).toBe(false);
    expect(isAccountKey("commune-consent")).toBe(false);
  });
});

describe("the auth store and account changes (#435)", () => {
  let qc: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );

  beforeEach(() => {
    localStorage.clear();
    qc = new QueryClient();
    h.bootUser = alice;
    h.expired = null;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("does not keep the previous person's data when someone else signs in", async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.user?.id).toBe("u-alice"));
    qc.setQueryData(["messages"], ["alice's conversation"]);
    localStorage.setItem("commune:recent-searches:u-alice", '["private"]');

    act(() => result.current.setUser(bob));

    expect(result.current.user?.id).toBe("u-bob");
    expect(qc.getQueryData(["messages"])).toBeUndefined();
    expect(localStorage.getItem("commune:recent-searches:u-alice")).toBeNull();
  });

  it("signs the tab out when a request finds the session over", async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.user?.id).toBe("u-alice"));
    qc.setQueryData(["billing"], { plan: "plus" });

    act(() => h.expired?.());

    expect(result.current.user).toBeNull();
    expect(qc.getQueryData(["billing"])).toBeUndefined();
  });
});
