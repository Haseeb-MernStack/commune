import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import FeedPage from "./FeedPage";

const mockUseFeed = vi.fn();
const mockUseAuth = vi.fn();

vi.mock("../components/Composer", () => ({ default: () => null }));
vi.mock("../components/PostList", () => ({
  default: ({ emptyState }: { emptyState?: React.ReactNode }) => <>{emptyState}</>,
}));
vi.mock("../hooks/usePosts", () => ({ useFeed: (type: string) => mockUseFeed(type) }));
vi.mock("../hooks/usePullToRefresh", () => ({
  usePullToRefresh: () => ({ pull: 0, refreshing: false, ready: false, indicatorHeight: 0 }),
}));
vi.mock("../store/auth", () => ({ useAuth: () => mockUseAuth() }));

describe("FeedPage following empty state", () => {
  it("suggests Explore when the Following feed is empty", async () => {
    const user = userEvent.setup();
    mockUseAuth.mockReturnValue({ user: { id: "me" } });
    mockUseFeed.mockReturnValue({ refetch: vi.fn() });

    render(
      <MemoryRouter>
        <FeedPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("tab", { name: "Following" }));

    expect(
      screen.getByRole("heading", { name: "Your Following feed is quiet" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Follow people to see their posts here.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore people and posts" })).toHaveAttribute(
      "href",
      "/explore",
    );
  });
});
