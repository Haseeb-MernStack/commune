import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminPage from "./AdminPage";
import CommunitiesPage from "./CommunitiesPage";
import ExplorePage from "./ExplorePage";
import SearchPage from "./SearchPage";

const mocks = vi.hoisted(() => ({
  latest: vi.fn(),
  trending: vi.fn(),
  communities: vi.fn(),
  reports: vi.fn(),
  searchUsers: vi.fn(),
}));

const empty = {
  data: undefined,
  isLoading: false,
  isError: false,
  isSuccess: false,
  hasNextPage: false,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
};

vi.mock("../store/auth", () => ({ useAuth: () => ({ user: { id: "me", role: "admin" } }) }));
vi.mock("../hooks/usePublic", () => ({
  usePublicPosts: mocks.latest,
  useTrendingPosts: mocks.trending,
}));
vi.mock("../hooks/useCommunities", () => ({
  useCommunities: mocks.communities,
  useCreateCommunity: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("../hooks/useModeration", () => ({
  useAdminReports: mocks.reports,
  useDismissReport: () => ({}),
  useResolveReport: () => ({}),
}));
vi.mock("../hooks/useErrors", () => ({
  useErrorEvents: () => ({ ...empty, isSuccess: true, data: [] }),
  useResolveError: () => ({}),
  useSlowInteractions: () => ({ ...empty, isSuccess: true, data: [] }),
}));
vi.mock("../hooks/useSearch", () => ({
  useSearchUsers: mocks.searchUsers,
  useSearchPosts: () => empty,
}));
vi.mock("../components/SuggestedPeople", () => ({ default: () => null }));
vi.mock("../components/PostList", () => ({ default: () => <p>post results</p> }));
vi.mock("../components/SearchBox", () => ({
  default: () => null,
  recordRecentSearch: vi.fn(),
}));

let navigate: ReturnType<typeof useNavigate>;
let location: ReturnType<typeof useLocation>;
function Probe() {
  navigate = useNavigate();
  location = useLocation();
  return null;
}

function open(url: string, page: ReactElement) {
  render(
    <MemoryRouter initialEntries={[url]}>
      {page}
      <Probe />
    </MemoryRouter>,
  );
}

const tab = (name: string) => screen.getByRole("tab", { name });
const selected = (name: string) => expect(tab(name)).toHaveAttribute("aria-selected", "true");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.latest.mockReturnValue(empty);
  mocks.trending.mockReturnValue(empty);
  mocks.communities.mockReturnValue({ ...empty, isSuccess: true, data: [] });
  mocks.reports.mockReturnValue(empty);
  mocks.searchUsers.mockReturnValue(empty);
});

describe("Explore", () => {
  it("opens ?tab=trending on Trending", () => {
    open("/explore?tab=trending", <ExplorePage />);
    selected("Trending");
    expect(mocks.trending).toHaveBeenLastCalledWith(true);
  });

  it("falls back to Latest for an unknown value, without showing it", () => {
    open("/explore?tab=bogus", <ExplorePage />);
    selected("Latest");
    expect(screen.queryByText(/bogus/)).toBeNull();
  });

  it("writes the tab to the URL and returns with Back", async () => {
    open("/explore", <ExplorePage />);
    await userEvent.click(tab("Trending"));
    expect(location.search).toBe("?tab=trending");

    act(() => void navigate(-1));
    selected("Latest");
  });
});

describe("Communities", () => {
  it("opens ?tab=mine on Joined", () => {
    open("/communities?tab=mine", <CommunitiesPage />);
    selected("Joined");
    expect(mocks.communities).toHaveBeenLastCalledWith({ q: undefined, mine: true });
  });
});

describe("Admin", () => {
  it("opens the section and status named in the URL", () => {
    open("/admin?status=resolved", <AdminPage />);
    selected("Moderation");
    selected("Resolved");
    expect(mocks.reports).toHaveBeenLastCalledWith("resolved");
  });

  it("opens the Errors section", () => {
    open("/admin?view=errors", <AdminPage />);
    selected("Errors");
  });

  it("replaces for a status filter and pushes for a section", async () => {
    open("/admin", <AdminPage />);
    await userEvent.click(tab("Errors"));
    await userEvent.click(tab("Moderation"));
    await userEvent.click(tab("Dismissed"));
    expect(location.search).toBe("?status=dismissed");

    // The status choice replaced the Moderation entry, so Back goes straight to Errors.
    act(() => void navigate(-1));
    selected("Errors");
  });
});

describe("Search", () => {
  it("opens ?type=posts on Posts and keeps the query when switching", async () => {
    open("/search?q=ada&type=posts", <SearchPage />);
    selected("Posts");

    await userEvent.click(tab("People"));
    expect(location.search).toBe("?q=ada");
    selected("People");
  });
});

describe("unrelated query parameters", () => {
  it.each([
    ["Explore", "/explore", <ExplorePage key="e" />, mocks.latest],
    ["Communities", "/communities", <CommunitiesPage key="c" />, mocks.communities],
    ["Admin", "/admin", <AdminPage key="a" />, mocks.reports],
    ["Search", "/search?q=ada", <SearchPage key="s" />, mocks.searchUsers],
  ])("do not re-render %s", (_name, url, page, hook) => {
    open(url, page);
    const renders = hook.mock.calls.length;

    act(() => void navigate(`${url}${url.includes("?") ? "&" : "?"}utm_source=docs`));

    expect(location.search).toContain("utm_source=docs");
    expect(hook.mock.calls.length).toBe(renders);
  });
});
