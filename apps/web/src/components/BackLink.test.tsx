import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import BackLink from "./BackLink";

describe("BackLink (#711)", () => {
  it("returns to the page the post was opened from", async () => {
    const user = userEvent.setup();
    renderApp("/u/bob");

    await user.click(screen.getByRole("button", { name: "Open post" }));
    await user.click(screen.getByRole("link", { name: "← Back" }));

    expect(screen.getByText("Bob's profile")).toBeInTheDocument();
  });

  it("goes to the feed when the post was opened directly", async () => {
    const user = userEvent.setup();
    renderApp("/posts/1");

    const link = screen.getByRole("link", { name: "← Back to feed" });
    expect(link).toHaveAttribute("href", "/");
    await user.click(link);

    expect(screen.getByText("Feed")).toBeInTheDocument();
  });
});

function renderApp(start: string) {
  render(
    <MemoryRouter initialEntries={[start]}>
      <Routes>
        <Route path="/" element={<p>Feed</p>} />
        <Route path="/u/bob" element={<Profile />} />
        <Route path="/posts/1" element={<BackLink />} />
      </Routes>
    </MemoryRouter>,
  );
}

function Profile() {
  const navigate = useNavigate();
  return (
    <>
      <p>Bob&apos;s profile</p>
      <button type="button" onClick={() => navigate("/posts/1")}>
        Open post
      </button>
    </>
  );
}
