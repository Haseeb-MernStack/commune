import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("FeedPage swipe between tabs", () => {
  const touch = (target: Element, type: string, x: number, y: number) => {
    const point = { clientX: x, clientY: y, identifier: 1, target } as unknown as Touch;
    const event = new Event(type, { bubbles: true }) as TouchEvent;
    Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [point] });
    Object.defineProperty(event, "changedTouches", { value: [point] });
    target.dispatchEvent(event);
  };
  const swipe = (target: Element, fromX: number, toX: number, dy = 0) => {
    act(() => {
      touch(target, "touchstart", fromX, 200);
      touch(target, "touchend", toX, 200 + dy);
    });
  };
  const setup = (user: { id: string } | null, coarse = true) => {
    mockUseAuth.mockReturnValue({ user });
    mockUseFeed.mockReturnValue({ refetch: vi.fn() });
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("pointer: coarse") ? coarse : false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    sessionStorage.clear();
    return render(
      <MemoryRouter>
        <FeedPage />
      </MemoryRouter>,
    );
  };
  const selected = () => screen.getByRole("tab", { selected: true }).textContent;

  afterEach(() => vi.unstubAllGlobals());

  it("moves to the next feed on a left swipe and back on a right swipe", () => {
    const { container } = setup({ id: "me" });
    const area = container.querySelector(".feed-swipe")!;
    expect(selected()).toBe("Everyone");

    swipe(area, 250, 100);
    expect(selected()).toBe("Following");

    swipe(area, 100, 250);
    expect(selected()).toBe("Everyone");
  });

  it("does nothing past the first or last feed", () => {
    const { container } = setup({ id: "me" });
    const area = container.querySelector(".feed-swipe")!;

    swipe(area, 100, 250);
    expect(selected()).toBe("Everyone");

    swipe(area, 250, 100);
    swipe(area, 250, 100);
    expect(selected()).toBe("Following");
  });

  it("ignores vertical scrolling and short drags", () => {
    const { container } = setup({ id: "me" });
    const area = container.querySelector(".feed-swipe")!;

    swipe(area, 250, 150, 200);
    swipe(area, 200, 170);
    expect(selected()).toBe("Everyone");
  });

  it("does not swipe for a pointer that is not touch", () => {
    const { container } = setup({ id: "me" }, false);
    swipe(container.querySelector(".feed-swipe")!, 250, 100);
    expect(selected()).toBe("Everyone");
  });

  it("does not swipe for a signed-out visitor, and leaves the tab buttons working", async () => {
    const { container } = setup(null);
    swipe(container.querySelector(".feed-swipe")!, 250, 100);
    expect(selected()).toBe("Everyone");

    await userEvent.setup().click(screen.getByRole("tab", { name: "Following" }));
    expect(selected()).toBe("Following");
  });

  it("leaves a swipe that starts in a text field alone", () => {
    const { container } = setup({ id: "me" });
    const area = container.querySelector(".feed-swipe")!;
    const field = document.createElement("textarea");
    area.appendChild(field);

    swipe(field, 250, 100);
    expect(selected()).toBe("Everyone");
  });
});
