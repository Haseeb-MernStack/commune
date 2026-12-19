import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { SelfUser } from "@commune/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import VerifyEmailPage from "./VerifyEmailPage";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  setUser: vi.fn(),
  acceptSession: vi.fn(),
  user: null as null | Partial<SelfUser>,
}));

vi.mock("../lib/api", () => ({ api: h.api }));
vi.mock("../lib/linkToken", () => ({
  readLinkToken: () => "a".repeat(96),
  clearLinkToken: vi.fn(),
}));
vi.mock("../store/auth", () => ({
  useAuth: () => ({ user: h.user, setUser: h.setUser, acceptSession: h.acceptSession }),
}));

const unverified = { id: "u1", username: "maya", emailVerified: false } as SelfUser;
const verified = { ...unverified, emailVerified: true } as SelfUser;

function page() {
  return (
    <MemoryRouter>
      <VerifyEmailPage />
    </MemoryRouter>
  );
}

/** Answers the confirmation, then /users/me with `me` (or its error). */
function answer(me: SelfUser | Error) {
  h.api.mockImplementation(async (path: string) => {
    if (path === "/auth/verify-email") return { ok: true };
    if (path === "/users/me") {
      if (me instanceof Error) throw me;
      return me;
    }
    throw new Error(`unexpected ${path}`);
  });
}

const meCalls = () => h.api.mock.calls.filter(([path]) => path === "/users/me").length;

beforeEach(() => {
  vi.resetAllMocks();
  h.user = null;
});

describe("VerifyEmailPage", () => {
  it("refreshes the account when it loads after the page opened", async () => {
    answer(verified);
    const { rerender } = render(page());
    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    expect(meCalls()).toBe(0); // nobody signed in yet

    // The session finishes loading with the account as it was before confirming.
    h.user = unverified;
    rerender(page());

    await waitFor(() => expect(h.setUser).toHaveBeenCalledWith(verified));
    expect(meCalls()).toBe(1);
  });

  it("refreshes a signed-in account once", async () => {
    h.user = unverified;
    answer(verified);
    const { rerender } = render(page());

    await waitFor(() => expect(h.setUser).toHaveBeenCalledWith(verified));
    rerender(page());
    expect(meCalls()).toBe(1);
  });

  it("keeps the success message when refreshing the account fails", async () => {
    h.user = unverified;
    answer(new Error("Network error"));
    render(page());

    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    await waitFor(() => expect(meCalls()).toBe(1));
    expect(screen.getByText("Email confirmed")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't confirm")).not.toBeInTheDocument();
    expect(h.setUser).not.toHaveBeenCalled();
  });

  it("does not refresh an account that is already confirmed", async () => {
    h.user = verified;
    answer(verified);
    render(page());

    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    expect(meCalls()).toBe(0);
  });

  it("shows the failure when the confirmation itself fails", async () => {
    h.user = unverified;
    h.api.mockRejectedValue(new Error("This link has expired."));
    render(page());

    expect(await screen.findByText("Couldn't confirm")).toBeInTheDocument();
    expect(screen.getByText("This link has expired.")).toBeInTheDocument();
    expect(meCalls()).toBe(0);
  });
});

describe("VerifyEmailPage for a new sign-up", () => {
  it("signs the person in with the session the link returns", async () => {
    const session = { accessToken: "token", user: verified };
    h.api.mockResolvedValue(session);
    render(page());
    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    expect(h.acceptSession).toHaveBeenCalledWith(session);
  });

  it("offers to log in when the link only confirmed an older account", async () => {
    h.api.mockResolvedValue(undefined);
    render(page());
    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    expect(h.acceptSession).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  });
});
