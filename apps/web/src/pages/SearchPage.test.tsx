import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SearchPage from "./SearchPage";

const h = vi.hoisted(() => ({
  posts: vi.fn(),
  users: vi.fn(),
}));

vi.mock("../hooks/useSearch", () => ({
  useSearchPosts: h.posts,
  useSearchUsers: h.users,
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("../components/SearchBox", () => ({
  default: () => <div />,
  recordRecentSearch: vi.fn(),
}));
vi.mock("../components/PostList", () => ({
  default: ({ emptyMessage }: { emptyMessage: string }) => <p>{emptyMessage}</p>,
}));

const result = (items: unknown[], hasNextPage = false) => ({
  data: { pages: [{ items }] },
  isLoading: false,
  isError: false,
  isSuccess: true,
  hasNextPage,
});

function Where() {
  const l = useLocation();
  return <output data-testid="url">{l.pathname + l.search}</output>;
}

function open(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <SearchPage />
      <Where />
    </MemoryRouter>,
  );
}

const url = () => screen.getByTestId("url").textContent;
const lastFilters = () => h.posts.mock.calls.at(-1)![1];

beforeEach(() => {
  h.posts.mockReset().mockReturnValue(result([{ id: "p1" }, { id: "p2" }]));
  h.users.mockReset().mockReturnValue(result([]));
});

describe("SearchPage post filters", () => {
  it("shows no filters on the people tab", () => {
    open("/search?q=ada");
    expect(screen.queryByRole("group", { name: "Filter posts" })).not.toBeInTheDocument();
  });

  it("starts with every filter off", () => {
    open("/search?q=ada&type=posts");
    expect(lastFilters()).toEqual({ since: undefined, hasImage: false, following: false });
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("reads the filters from the URL, so reload and shared links work", () => {
    open("/search?q=ada&type=posts&since=week&media=image&from=following");
    expect(lastFilters()).toEqual({ since: "week", hasImage: true, following: true });
    expect(screen.getByLabelText("Posted")).toHaveValue("week");
    expect(screen.getByLabelText("Media")).toHaveValue("image");
    expect(screen.getByLabelText("From")).toHaveValue("following");
  });

  it("ignores values it does not know instead of sending them", () => {
    open("/search?q=ada&type=posts&since=decade&media=video&from=bots");
    expect(lastFilters()).toEqual({ since: undefined, hasImage: false, following: false });
  });

  it("puts a changed filter in the URL and keeps the rest of it", async () => {
    const user = userEvent.setup();
    open("/search?q=ada&type=posts");
    await user.selectOptions(screen.getByLabelText("Posted"), "month");
    await user.selectOptions(screen.getByLabelText("Media"), "image");
    await user.selectOptions(screen.getByLabelText("From"), "following");
    expect(new URLSearchParams(url()!.split("?")[1])).toEqual(
      new URLSearchParams("q=ada&type=posts&since=month&media=image&from=following"),
    );
    expect(lastFilters()).toEqual({ since: "month", hasImage: true, following: true });
  });

  it("leaves a filter out of the URL when it is set back to the default", async () => {
    const user = userEvent.setup();
    open("/search?q=ada&type=posts&since=day");
    await user.selectOptions(screen.getByLabelText("Posted"), "any");
    expect(url()).toBe("/search?q=ada&type=posts");
  });

  it("clears every filter with one button and keeps the search", async () => {
    const user = userEvent.setup();
    open("/search?q=ada&type=posts&since=year&media=image&from=following");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(url()).toBe("/search?q=ada&type=posts");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("says how many posts were found, politely", () => {
    h.posts.mockReturnValue(result([{ id: "p1" }, { id: "p2" }], true));
    open("/search?q=ada&type=posts");
    expect(screen.getByRole("status")).toHaveTextContent("2+ posts found.");
  });

  it("says when nothing matches the words and the filters", () => {
    h.posts.mockReturnValue(result([]));
    open("/search?q=ada&type=posts&media=image");
    expect(screen.getByRole("status")).toHaveTextContent("No posts match.");
    expect(screen.getByText("No posts match those words and filters.")).toBeInTheDocument();
  });
});
