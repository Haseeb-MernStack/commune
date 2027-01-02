import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import NotificationsPage from "./NotificationsPage";

const mockUseNotifications = vi.fn();
const mockMarkAllRead = vi.fn();

vi.mock("../components/PushSettings", () => ({ default: () => null }));
vi.mock("../components/SoundSettings", () => ({ default: () => null }));
vi.mock("../hooks/useSocial", () => ({
  useNotifications: () => mockUseNotifications(),
  useMarkAllRead: () => ({ mutate: mockMarkAllRead }),
}));

describe("NotificationsPage empty state", () => {
  it("explains what will appear and links to Explore", () => {
    mockUseNotifications.mockReturnValue({
      isLoading: false,
      isError: false,
      isSuccess: true,
      data: [],
    });

    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "You're all caught up" })).toBeInTheDocument();
    expect(
      screen.getByText("Likes, comments and new followers will show up here."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore Commune" })).toHaveAttribute(
      "href",
      "/explore",
    );
  });

  it("does not show the empty state while notifications are loading", () => {
    mockUseNotifications.mockReturnValue({
      isLoading: true,
      isError: false,
      isSuccess: false,
      data: undefined,
    });

    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("heading", { name: "You're all caught up" })).not.toBeInTheDocument();
  });

  it("does not show the empty state when notifications fail to load", () => {
    mockUseNotifications.mockReturnValue({
      isLoading: false,
      isError: true,
      isSuccess: false,
      error: new Error("Could not load notifications."),
      data: undefined,
    });

    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Could not load notifications.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "You're all caught up" })).not.toBeInTheDocument();
  });
});
