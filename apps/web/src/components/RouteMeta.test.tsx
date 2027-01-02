import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { RouteMeta } from "../App";

let navigate: ReturnType<typeof useNavigate>;
function NavigateHandle() {
  navigate = useNavigate();
  return null;
}

function renderRoutes(initial: string) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <RouteMeta />
      <NavigateHandle />
      <main id="main" tabIndex={-1}>
        content
      </main>
    </MemoryRouter>,
  );
}

describe("RouteMeta", () => {
  it("announces the new page title through a polite live region", async () => {
    renderRoutes("/explore");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Explore"));

    act(() => navigate("/news"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Latest news"));
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });

  it("announces again when the next page has the same title", async () => {
    renderRoutes("/posts/1");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Post"));

    // The text leaves the live region first, so setting "Post" again is a change it announces.
    act(() => navigate("/posts/2"));
    expect(screen.getByRole("status").textContent).toBe("");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Post"));
  });

  it("does not move focus on the first page load", async () => {
    renderRoutes("/explore");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Explore"));
    expect(document.getElementById("main")).not.toHaveFocus();
  });

  it("moves focus to the main region after a route change and after Back", () => {
    renderRoutes("/explore");
    act(() => navigate("/news"));
    expect(document.getElementById("main")).toHaveFocus();

    act(() => navigate(-1));
    expect(document.getElementById("main")).toHaveFocus();
  });
});
