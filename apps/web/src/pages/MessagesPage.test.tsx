import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MessageDTO } from "@commune/shared";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { loadOlder, useMarkRead, useSendMessage, useThread } from "../hooks/useMessages";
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

describe("MessagesPage loading earlier messages (#710)", () => {
  it("shows an error and lets the person try again when the request fails", async () => {
    const user = userEvent.setup();
    renderThread();
    vi.mocked(loadOlder)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ items: [message("m0", "First hello")], nextCursor: null });

    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load earlier messages.");
    expect(screen.getByText("Latest message")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("First hello")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(loadOlder).toHaveBeenLastCalledWith("c1", "cursor-1");
  });
});

function renderThread() {
  Element.prototype.scrollIntoView = vi.fn();
  mockUseConversations.mockReturnValue({ data: [], isLoading: false, isError: false });
  vi.mocked(useMarkRead).mockReturnValue({ mutate: vi.fn() } as never);
  vi.mocked(useSendMessage).mockReturnValue({ isError: false, mutateAsync: vi.fn() } as never);
  vi.mocked(useThread).mockReturnValue({
    isLoading: false,
    isError: false,
    isSuccess: true,
    data: { conversation: null, items: [message("m1", "Latest message")], nextCursor: "cursor-1" },
  } as never);

  render(
    <MemoryRouter initialEntries={["/messages/c1"]}>
      <Routes>
        <Route path="/messages/:id" element={<MessagesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function message(id: string, text: string): MessageDTO {
  return {
    id,
    conversationId: "c1",
    text,
    senderId: "other",
    createdAt: "2026-12-01T10:00:00.000Z",
  };
}
