import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ContactPage from "./ContactPage";

vi.mock("../lib/api", () => ({ api: vi.fn() }));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));

describe("ContactPage autocomplete", () => {
  it("turns off autocomplete for the message text so it is not saved by the browser", () => {
    render(<ContactPage />);

    expect(screen.getByLabelText("Message")).toHaveAttribute("autocomplete", "off");
  });
});
