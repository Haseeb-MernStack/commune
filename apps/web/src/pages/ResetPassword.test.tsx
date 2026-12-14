import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ResetPasswordPage from "./ResetPassword";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("../lib/api", () => ({ api: h.api }));
vi.mock("../lib/linkToken", () => ({
  readLinkToken: () => "a".repeat(96),
  clearLinkToken: vi.fn(),
}));
vi.mock("react-router-dom", async (original) => ({
  ...(await original<typeof import("react-router-dom")>()),
  useNavigate: () => h.navigate,
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <ResetPasswordPage />
    </MemoryRouter>,
  );
}

const ui = {
  password: () => screen.getByLabelText("New password"),
  confirm: () => screen.getByLabelText("Repeat password"),
  submit: () => screen.getByRole("button", { name: "Update password" }),
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ResetPasswordPage", () => {
  it("shows a mismatched repeat without the request-a-new-link link", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(ui.password(), "correct-horse");
    await user.type(ui.confirm(), "wrong-horse");
    await user.click(ui.submit());

    expect(screen.getByText(/don't match/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Request a new link" })).not.toBeInTheDocument();
    expect(h.api).not.toHaveBeenCalled();
  });

  it("shows a too-short password without the request-a-new-link link", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(ui.password(), "short");
    await user.type(ui.confirm(), "short");
    await user.click(ui.submit());

    expect(screen.getByText(/8 characters/, { selector: "p.error" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Request a new link" })).not.toBeInTheDocument();
    expect(h.api).not.toHaveBeenCalled();
  });

  it("keeps the request-a-new-link link for an expired or used link error from the API", async () => {
    h.api.mockRejectedValue(new Error("This link is invalid or has expired"));
    const user = userEvent.setup();
    renderPage();
    await user.type(ui.password(), "correct-horse");
    await user.type(ui.confirm(), "correct-horse");
    await user.click(ui.submit());

    expect(await screen.findByText(/invalid or has expired/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
