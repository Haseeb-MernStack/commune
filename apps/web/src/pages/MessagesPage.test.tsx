import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MessagesPage from "./MessagesPage";

const mockUseConversations = vi.fn();
const mockUseThread = vi.fn();
const mockLoadOlder = vi.fn();
const mockSendMessage = { isError: false, error: null, mutateAsync: vi.fn() };
const mockMarkRead = { mutate: vi.fn() };
const mockDeleteMessage = { isPending: false, mutate: vi.fn() };
const mockClearChat = { isPending: false, mutate: vi.fn() };

vi.mock("../hooks/useMessages", () => ({
  PENDING_PREFIX: "tmp-",
  loadOlder: (...args: unknown[]) => mockLoadOlder(...args),
  useConversations: () => mockUseConversations(),
  useClearChat: () => mockClearChat,
  useDeleteMessage: () => mockDeleteMessage,
  useMarkRead: () => mockMarkRead,
  useSendMessage: () => mockSendMessage,
  useStartChat: vi.fn(),
  useThread: (...args: unknown[]) => mockUseThread(...args),
}));
vi.mock("../lib/realtime", () => ({
  joinConversation: vi.fn(),
  noteTyping: vi.fn(),
  stopTyping: vi.fn(),
  useRealtime: () => false,
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: { id: "me" } }) }));

Element.prototype.scrollIntoView = vi.fn();

const threadPage = {
  items: [
    {
      id: "m2",
      conversationId: "c1",
      senderId: "other",
      text: "Latest message",
      createdAt: "2026-01-02T00:00:00.000Z",
    },
  ],
  nextCursor: "cursor-1",
  conversation: {
    id: "c1",
    other: { id: "other", username: "alice", bio: "", avatarUrl: null, plus: false },
    lastMessage: null,
    lastMessageAt: "2026-01-02T00:00:00.000Z",
    unread: 0,
    seenByOther: false,
  },
};

function renderThread() {
  render(
    <MemoryRouter initialEntries={["/messages/c1"]}>
      <Routes>
        <Route path="/messages/:id" element={<MessagesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockLoadOlder.mockReset();
  mockDeleteMessage.mutate.mockReset();
  mockDeleteMessage.isPending = false;
  mockClearChat.mutate.mockReset();
  mockClearChat.isPending = false;
  mockUseConversations.mockReturnValue({ data: [], isLoading: false, isError: false });
  mockUseThread.mockReturnValue({ data: threadPage, isLoading: false, isError: false });
});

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

describe("MessagesPage message field", () => {
  it("turns off autocomplete so private message text is not saved by the browser", () => {
    renderThread();

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveAttribute("autocomplete", "off");
  });
});

describe("MessagesPage loading earlier messages", () => {
  it("shows an error and re-enables the button when the request fails", async () => {
    const user = userEvent.setup();
    mockLoadOlder.mockRejectedValueOnce(new Error("Network error"));
    renderThread();

    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load earlier messages.");
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBeEnabled();
    expect(screen.getByText("Latest message")).toBeInTheDocument();
  });

  it("retries after a failure and keeps the messages already shown", async () => {
    const user = userEvent.setup();
    mockLoadOlder.mockRejectedValueOnce(new Error("Network error")).mockResolvedValueOnce({
      items: [
        {
          id: "m1",
          conversationId: "c1",
          senderId: "other",
          text: "Older message",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      nextCursor: null,
    });
    renderThread();

    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Older message")).toBeInTheDocument();
    expect(screen.getByText("Latest message")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).not.toBeInTheDocument();
    expect(mockLoadOlder).toHaveBeenCalledTimes(2);
  });
});

describe("MessagesPage delete and clear", () => {
  it("asks before deleting my message, then deletes it", async () => {
    const user = userEvent.setup();
    mockUseThread.mockReturnValue({
      data: {
        ...threadPage,
        items: [{ ...threadPage.items[0], id: "mine1", senderId: "me", text: "My message" }],
      },
      isLoading: false,
      isError: false,
    });
    renderThread();

    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete message" }));
    expect(screen.getByText("Delete for everyone?")).toBeInTheDocument();
    expect(mockDeleteMessage.mutate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(mockDeleteMessage.mutate).toHaveBeenCalledWith("mine1", expect.anything());
  });

  it("shows a tombstone without offering delete for a deleted message", () => {
    mockUseThread.mockReturnValue({
      data: {
        ...threadPage,
        items: [
          {
            ...threadPage.items[0],
            id: "mine1",
            senderId: "me",
            text: "",
            deletedAt: "2026-01-02T00:00:01.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
    renderThread();

    expect(screen.getByText("This message was deleted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Message options" })).not.toBeInTheDocument();
  });

  it("does not offer delete on the other person's message", () => {
    renderThread();
    expect(screen.queryByRole("button", { name: "Message options" })).not.toBeInTheDocument();
  });

  it("asks before clearing the chat, then clears it", async () => {
    const user = userEvent.setup();
    renderThread();

    await user.click(screen.getByRole("button", { name: "Clear chat" }));
    expect(screen.getByText("Clear chat for you?")).toBeInTheDocument();
    expect(mockClearChat.mutate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(mockClearChat.mutate).toHaveBeenCalledWith(undefined, expect.anything());
  });

  it("disables an open clear confirmation while message deletion is pending", async () => {
    const user = userEvent.setup();
    mockUseThread.mockReturnValue({
      data: {
        ...threadPage,
        items: [{ ...threadPage.items[0], id: "mine1", senderId: "me", text: "My message" }],
      },
      isLoading: false,
      isError: false,
    });
    mockDeleteMessage.mutate.mockImplementation(() => {
      mockDeleteMessage.isPending = true;
    });
    renderThread();

    await user.click(screen.getByRole("button", { name: "Clear chat" }));
    await user.click(screen.getByRole("button", { name: "Message options" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete message" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  });

  it("shows the empty state when the chat has no messages", () => {
    mockUseThread.mockReturnValue({
      data: { ...threadPage, items: [], nextCursor: null },
      isLoading: false,
      isError: false,
    });
    renderThread();
    expect(screen.getByText("No messages yet. Say hello!")).toBeInTheDocument();
  });
});
