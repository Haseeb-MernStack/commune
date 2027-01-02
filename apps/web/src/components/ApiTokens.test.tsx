import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiTokenDTO } from "@commune/shared";
import ApiTokens from "./ApiTokens";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: h.api,
}));

const token = (n: number, over: Partial<ApiTokenDTO> = {}): ApiTokenDTO => ({
  id: `t${n}`,
  name: `script ${n}`,
  prefix: `cmn_ab${n}x`,
  scopes: ["read:profile"],
  createdAt: "2026-12-01T10:00:00.000Z",
  expiresAt: "2027-01-01T10:00:00.000Z",
  lastUsedAt: null,
  ...over,
});

let tokens: ApiTokenDTO[];

beforeEach(() => {
  tokens = [];
  h.api.mockReset();
  h.api.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
    if (path === "/users/me/tokens" && !options?.method) return Promise.resolve({ items: tokens });
    if (path === "/users/me/tokens" && options?.method === "POST") {
      const made = token(9, { name: (options.body as { name: string }).name });
      tokens = [made, ...tokens];
      return Promise.resolve({ ...made, token: "cmn_theSecretValue" });
    }
    if (options?.method === "DELETE") {
      tokens = tokens.filter((t) => path !== `/users/me/tokens/${t.id}`);
      return Promise.resolve(undefined);
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

function view() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ApiTokens />
    </QueryClientProvider>,
  );
}

describe("ApiTokens", () => {
  it("lists tokens with scopes, last use and expiry, but no secret", async () => {
    tokens = [token(1, { lastUsedAt: "2026-12-10T08:00:00.000Z", scopes: ["read:posts"] })];
    view();
    expect(await screen.findByText("script 1")).toBeInTheDocument();
    expect(screen.getByText(/cmn_ab1x…/)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Your access tokens" });
    expect(within(list).getByText(/Read posts/)).toBeInTheDocument();
    expect(screen.getByText(/Last used/)).toBeInTheDocument();
  });

  it("shows 'Never used' for a token nobody has used", async () => {
    tokens = [token(1)];
    view();
    expect(await screen.findByText(/Never used/)).toBeInTheDocument();
  });

  it("creates a token, shows the secret once, and forgets it when closed", async () => {
    view();
    await screen.findByText("You have no active tokens.");
    await userEvent.type(screen.getByLabelText("Name"), "backup");
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));

    const box = await screen.findByLabelText("Your new access token");
    expect(box).toHaveValue("cmn_theSecretValue");
    expect(h.api).toHaveBeenCalledWith(
      "/users/me/tokens",
      expect.objectContaining({
        method: "POST",
        body: { name: "backup", scopes: ["read:profile"], expiresInDays: 30 },
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByDisplayValue("cmn_theSecretValue")).not.toBeInTheDocument();
    // The list that is shown afterwards never carries the secret.
    expect(await screen.findByText("backup")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("theSecretValue");
  });

  it("needs a name and at least one scope", async () => {
    view();
    await screen.findByText("You have no active tokens.");
    const create = screen.getByRole("button", { name: "Create token" });
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Name"), "x");
    expect(create).toBeEnabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Read your profile" }));
    expect(create).toBeDisabled();
  });

  it("revokes a token", async () => {
    tokens = [token(1), token(2)];
    view();
    await userEvent.click(await screen.findByRole("button", { name: "Revoke token script 1" }));
    await waitFor(() => expect(screen.queryByText("script 1")).not.toBeInTheDocument());
    expect(screen.getByText("script 2")).toBeInTheDocument();
  });

  it("stops offering to create once five tokens are active", async () => {
    tokens = [1, 2, 3, 4, 5].map((n) => token(n));
    view();
    await screen.findByText("script 5");
    await userEvent.type(screen.getByLabelText("Name"), "sixth");
    expect(screen.getByRole("button", { name: "Create token" })).toBeDisabled();
    expect(screen.getByText(/Revoke a token to create another/)).toBeInTheDocument();
  });
});
