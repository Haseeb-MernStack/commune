import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import MessagesPage from "./MessagesPage";

const mockUseConversations = vi.fn();

vi.mock("../hooks/useMessages", () => ({
  PENDING_PREFIX: "pending:",
  loadOlder: vi.fn(),
  useConversations: () => mockUseConversations(),
  useMarkRead: vi.fn(),
  useSendMessage: vi.fn(),
  useStartChat: vi.fn(),
  useThread: vi.fn(),
}));
vi.mock("../lib/realtime", () => ({
  joinConversation: vi.fn(),
  noteTyping: vi.fn(),
  stopTyping: vi.fn(),
  useRealtime: vi.fn(),
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: { id: "me" } }) }));

describe("MessagesPage empty conversations state", () => {
  it("shows how to start a conversation and links to Explore", () => {
    mockUseConversations.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      isSuccess: true,
    });

    render(
      <MemoryRouter>
        <MessagesPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "No conversations yet" })).toBeInTheDocument();
    expect(
      screen.getByText("Visit someone's profile to start a conversation."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore people" })).toHaveAttribute(
      "href",
      "/explore",
    );
  });

  it("does not show the empty state while conversations are loading", () => {
    mockUseConversations.mockReturnValue({ data: undefined, isLoading: true, isError: false });

    render(
      <MemoryRouter>
        <MessagesPage />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("heading", { name: "No conversations yet" })).not.toBeInTheDocument();
  });

  it("hides stale empty data when a conversation refresh fails", () => {
    mockUseConversations.mockReturnValue({
      data: [],
      isLoading: false,
      isError: true,
      isSuccess: false,
    });

    render(
      <MemoryRouter>
        <MessagesPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Could not load messages.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No conversations yet" })).not.toBeInTheDocument();
  });
});
