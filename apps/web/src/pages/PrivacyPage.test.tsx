import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { CONTACT_MESSAGE_RETENTION_DAYS } from "@commune/shared";
import PrivacyPage from "./PrivacyPage";

describe("PrivacyPage", () => {
  it("says how long contact form messages are kept", () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );
    const section = screen.getByRole("heading", { name: "How long we keep data" }).parentElement;
    expect(section).toHaveTextContent(
      `Messages you send through the contact form are deleted from our database after ${CONTACT_MESSAGE_RETENTION_DAYS} days`,
    );
  });
});
