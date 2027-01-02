import type { PostDTO } from "@commune/shared";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PostCard from "./PostCard";

const pin = vi.hoisted(() => ({ mutate: vi.fn() }));
const me = vi.hoisted(() => ({ id: "a1" }));

const idle = () => ({
  mutate: vi.fn(),
  reset: vi.fn(),
  isPending: false,
  isError: false,
  error: null,
});

vi.mock("../store/auth", () => ({ useAuth: () => ({ user: { id: me.id, role: "user" } }) }));
vi.mock("../hooks/usePosts", () => ({
  useToggleLike: () => idle(),
  useDeletePost: () => idle(),
  useUndoableDeletePost: () => idle(),
  useUpdatePost: () => idle(),
  usePinPost: () => ({ ...idle(), mutate: pin.mutate }),
}));
vi.mock("../lib/pendingDeletes", () => ({ useHiddenPosts: () => new Set<string>() }));
vi.mock("../hooks/useBookmarks", () => ({ useToggleBookmark: () => idle() }));
vi.mock("../hooks/usePayments", () => ({ formatPrice: () => "$1", useCheckout: () => idle() }));
vi.mock("../hooks/useBlocks", () => ({ useSetBlock: () => idle() }));
vi.mock("../lib/haptics", () => ({ tap: vi.fn() }));

const post: PostDTO = {
  id: "p1",
  content: "My first post",
  imageUrl: null,
  author: { id: "a1", username: "alice", avatarUrl: null, plus: false },
  likeCount: 0,
  commentCount: 0,
  likedByMe: false,
  bookmarkedByMe: false,
  community: null,
  priceCents: null,
  locked: false,
  premiumContent: null,
  createdAt: "2025-01-15T00:00:00.000Z",
  editedAt: null,
};

function show(p: PostDTO) {
  render(
    <MemoryRouter>
      <PostCard post={p} />
    </MemoryRouter>,
  );
}

const openMenu = () =>
  userEvent.click(screen.getByRole("button", { name: "More options for the post by @alice" }));

describe("Pin to profile", () => {
  beforeEach(() => {
    pin.mutate.mockClear();
    me.id = "a1";
  });

  it("offers Pin to profile on your own post", async () => {
    show(post);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Pin to profile" }));
    expect(pin.mutate).toHaveBeenCalledWith({ id: "p1", pin: true });
  });

  it("shows the Pinned label and offers Unpin on a pinned post", async () => {
    show({ ...post, pinned: true });
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Unpin from profile" }));
    expect(pin.mutate).toHaveBeenCalledWith({ id: "p1", pin: false });
  });

  it("does not offer pinning on someone else's post", async () => {
    me.id = "someone-else";
    show(post);
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: /pin/i })).not.toBeInTheDocument();
  });
});
