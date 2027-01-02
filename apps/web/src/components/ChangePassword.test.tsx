import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChangePassword from "./ChangePassword";

const h = vi.hoisted(() => ({ api: vi.fn(), setAccessToken: vi.fn(), setUser: vi.fn() }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: h.api,
  setAccessToken: h.setAccessToken,
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ setUser: h.setUser }) }));

function renderForm() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ChangePassword />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const field = (name: string | RegExp) => screen.getByLabelText(name);

async function fill(current: string, next: string, confirm = next) {
  const user = userEvent.setup();
  await user.type(field("Current password"), current);
  await user.type(field(/^New password/), next);
  await user.type(field("Repeat new password"), confirm);
  await user.click(screen.getByRole("button", { name: "Change password" }));
}

beforeEach(() => vi.resetAllMocks());

describe("ChangePassword", () => {
  it("sends both passwords and keeps this browser signed in with the new session", async () => {
    const user = { id: "u1", username: "sam" };
    h.api.mockResolvedValue({ user, accessToken: "fresh" });
    renderForm();
    await fill("correct-horse-battery", "a-new-long-password");

    expect(await screen.findByText("Your password was changed.")).toBeInTheDocument();
    expect(h.api).toHaveBeenCalledExactlyOnceWith("/me/password", {
      method: "POST",
      body: { currentPassword: "correct-horse-battery", newPassword: "a-new-long-password" },
    });
    expect(h.setAccessToken).toHaveBeenCalledWith("fresh");
    expect(h.setUser).toHaveBeenCalledWith(user);
    for (const name of ["Current password", /^New password/, "Repeat new password"]) {
      expect(field(name)).toHaveValue("");
    }
  });

  it.each([
    ["the two new passwords differ", "a-new-long-password", "a-new-long-passwort", /don't match/],
    ["it is the current one", "correct-horse-battery", "correct-horse-battery", /different from/],
  ])("sends nothing when %s", async (_why, next, confirm, message) => {
    renderForm();
    await fill("correct-horse-battery", next, confirm);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(h.api).not.toHaveBeenCalled();
  });

  it("takes an old message away as soon as something is typed", async () => {
    const user = userEvent.setup();
    h.api.mockRejectedValueOnce(new Error("That password is not correct"));
    renderForm();
    await fill("correct-horse-battery", "a-new-long-password", "a-new-long-passwor");
    expect(screen.getByRole("alert")).toHaveTextContent(/don't match/);
    await user.type(field("Repeat new password"), "d");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const save = screen.getByRole("button", { name: "Change password" });
    await user.click(save);
    expect(await screen.findByText("That password is not correct")).toBeInTheDocument();
    await user.type(field("Current password"), "!");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    h.api.mockResolvedValue({ user: { id: "u1" }, accessToken: "fresh" });
    await user.click(save);
    expect(await screen.findByText("Your password was changed.")).toBeInTheDocument();
    await user.type(field("Current password"), "x");
    expect(screen.queryByText("Your password was changed.")).not.toBeInTheDocument();
  });

  it("shows the server's answer and keeps what was typed", async () => {
    h.api.mockRejectedValue(new Error("That password is not correct"));
    renderForm();
    await fill("not-my-password", "a-new-long-password");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("That password is not correct"),
    );
    expect(field(/^New password/)).toHaveValue("a-new-long-password");
    expect(h.setAccessToken).not.toHaveBeenCalled();
  });
});
