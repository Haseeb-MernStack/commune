import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Page, SecurityEventDTO } from "@commune/shared";
import SecurityActivity from "./SecurityActivity";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: h.api,
}));

const event = (id: string, type: SecurityEventDTO["type"], device: string): SecurityEventDTO => ({
  id,
  type,
  ip: "203.0.113.0/24",
  device,
  createdAt: "2026-12-01T10:00:00.000Z",
});

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SecurityActivity />
    </QueryClientProvider>,
  );
}

beforeEach(() => h.api.mockReset());

describe("SecurityActivity", () => {
  it("lists events with the device and the shortened network", async () => {
    h.api.mockResolvedValue({
      items: [
        event("1", "sign_in", "Firefox on Windows"),
        event("2", "password_reset", "Safari on iOS"),
      ],
      nextCursor: null,
    } satisfies Page<SecurityEventDTO>);
    renderList();
    expect(await screen.findByText("Signed in")).toBeInTheDocument();
    expect(screen.getByText(/Password reset/)).toBeInTheDocument();
    expect(screen.getByText(/Firefox on Windows/)).toBeInTheDocument();
    expect(screen.getAllByText(/203\.0\.113\.0\/24/)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /older/i })).not.toBeInTheDocument();
  });

  it("loads older activity with the cursor", async () => {
    h.api
      .mockResolvedValueOnce({
        items: [event("1", "sign_in", "Firefox on Windows")],
        nextCursor: "1",
      })
      .mockResolvedValueOnce({
        items: [event("0", "account_created", "Chrome on Android")],
        nextCursor: null,
      });
    renderList();
    await userEvent.click(await screen.findByRole("button", { name: /show older activity/i }));
    expect(await screen.findByText("Account created")).toBeInTheDocument();
    expect(h.api.mock.calls[1]?.[0]).toBe("/users/me/security-events?cursor=1");
  });

  it("says so when nothing is recorded and when loading fails", async () => {
    h.api.mockResolvedValueOnce({ items: [], nextCursor: null });
    const { unmount } = renderList();
    expect(await screen.findByText(/nothing has been recorded/i)).toBeInTheDocument();
    unmount();
    h.api.mockRejectedValueOnce(new Error("boom"));
    renderList();
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
  });
});
