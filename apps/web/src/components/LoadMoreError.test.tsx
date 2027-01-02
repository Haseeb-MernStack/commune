import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider, useInfiniteQuery } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import PostList from "./PostList";
import CommunityMembersPage from "../pages/CommunityMembersPage";
import { useCommunityMembers } from "../hooks/useCommunities";
import type { useFeed } from "../hooks/usePosts";

vi.mock("./PostCard", () => ({
  default: ({ post }: { post: { id: string } }) => <article>{post.id}</article>,
}));
vi.mock("../hooks/useCommunities", () => ({
  useCommunity: () => ({ data: undefined }),
  useCommunityMembers: vi.fn(),
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("../pages/FollowListPage", () => ({
  PersonRow: ({ person }: { person: { id: string } }) => <li>{person.id}</li>,
}));

/** Stands in for the browser: `see(true)` scrolls the end of the list into the loading area. */
let see: (visible: boolean) => Promise<void>;
let visible: boolean;

beforeEach(() => {
  visible = false;
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      report: () => void;
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        this.report = () => callback([{ isIntersecting: visible }]);
      }
      observe() {
        observers.add(this.report);
        this.report(); // like a browser, which reports the current state first
      }
      disconnect() {
        observers.delete(this.report);
      }
    },
  );
  see = async (next) => {
    visible = next;
    await act(async () => {
      [...observers].forEach((report) => report());
      await new Promise((r) => setTimeout(r, 20));
    });
  };
});
afterEach(() => vi.unstubAllGlobals());

/** A list whose first page loads and whose second page fails until `online` is true. */
function setup() {
  const server = { online: false };
  const load = vi.fn(async ({ pageParam }: { pageParam: string | undefined }) => {
    if (!pageParam) return { items: [{ id: "one" }], nextCursor: "c2" };
    if (!server.online) throw new Error("Failed to fetch");
    return { items: [{ id: "two" }], nextCursor: null };
  });
  function Feed() {
    const query = useInfiniteQuery({
      queryKey: ["feed"],
      retry: false,
      initialPageParam: undefined as string | undefined,
      queryFn: load,
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    });
    return (
      <PostList query={query as unknown as ReturnType<typeof useFeed>} emptyMessage="No posts." />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Feed />
    </QueryClientProvider>,
  );
  return { load, server };
}

describe("a next page that fails to load", () => {
  it("shows one message with Retry, keeps the posts and does not ask again", async () => {
    const { load } = setup();
    await screen.findByText("one");
    await see(true);

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load more posts");
    expect(screen.getByText("one")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(screen.queryByText("You're all caught up")).not.toBeInTheDocument();

    await see(true);
    await see(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads the same page when Retry is pressed", async () => {
    const { load, server } = setup();
    await screen.findByText("one");
    await see(true);
    server.online = true;
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByText("two")).toBeInTheDocument();
    expect(load.mock.calls.map(([{ pageParam }]) => pageParam)).toEqual([undefined, "c2", "c2"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("You're all caught up")).toBeInTheDocument();
  });

  it("tries once more after the person scrolls away and back", async () => {
    const { load, server } = setup();
    await screen.findByText("one");
    await see(true);
    await screen.findByRole("alert");
    await see(false);
    await see(true);
    expect(load).toHaveBeenCalledTimes(3);
    await see(true);
    expect(load).toHaveBeenCalledTimes(3);

    server.online = true;
    await see(false);
    await see(true);
    expect(await screen.findByText("two")).toBeInTheDocument();
  });

  it("keeps the members page open", () => {
    vi.mocked(useCommunityMembers).mockReturnValue({
      data: { pages: [{ items: [{ id: "ana", role: "member" }], nextCursor: "c2" }] },
      isLoading: false,
      isError: true,
      isFetchNextPageError: true,
      isFetchingNextPage: false,
      hasNextPage: true,
      error: new Error("Failed to fetch"),
    } as unknown as ReturnType<typeof useCommunityMembers>);
    render(
      <MemoryRouter>
        <CommunityMembersPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("ana")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load more members");
  });
});
