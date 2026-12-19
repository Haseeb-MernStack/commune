import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CheckEmail, { RESEND_WAIT } from "./CheckEmail";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", () => ({ api: h.api }));

beforeEach(() => {
  h.api.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => vi.useRealTimers());

describe("CheckEmail", () => {
  it("waits before a second link can be asked for after signing up", async () => {
    render(<CheckEmail email="sam@example.com" reason="signup" onBack={() => undefined} />);
    const button = screen.getByRole("button", { name: new RegExp(`in ${RESEND_WAIT}s`) });
    expect(button).toBeDisabled();
    // One second at a time: each tick schedules the next one after React has rendered.
    for (let i = 0; i < RESEND_WAIT; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    expect(screen.getByRole("button", { name: "Send a new link" })).toBeEnabled();
  });

  it("asks for a new link and waits again", async () => {
    h.api.mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<CheckEmail email="sam@example.com" reason="signin" onBack={() => undefined} />);
    await user.click(screen.getByRole("button", { name: "Send a new link" }));
    expect(h.api).toHaveBeenCalledWith("/auth/request-verification", {
      method: "POST",
      body: { email: "sam@example.com" },
    });
    expect(await screen.findByText(/a new link is on its way/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`in ${RESEND_WAIT}s`) })).toBeDisabled();
  });

  it("says so when the link could not be requested", async () => {
    h.api.mockRejectedValue(new Error("limit"));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<CheckEmail email="sam@example.com" reason="signin" onBack={() => undefined} />);
    await user.click(screen.getByRole("button", { name: "Send a new link" }));
    expect(await screen.findByText(/Could not send a link/)).toBeInTheDocument();
  });

  it("offers a way back", async () => {
    const back = vi.fn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<CheckEmail email="sam@example.com" reason="signup" onBack={back} />);
    await user.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(back).toHaveBeenCalled();
  });
});
