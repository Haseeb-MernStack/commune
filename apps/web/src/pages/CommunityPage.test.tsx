import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import CommunityPage from "./CommunityPage";

const mockUseCommunity = vi.fn();

vi.mock("../hooks/useCommunities", () => ({
  useCommunity: (slug: string) => mockUseCommunity(slug),
  useCommunityPosts: () => ({ data: undefined, isLoading: false, isError: false }),
  useMembership: () => ({
    join: { mutate: vi.fn(), isPending: false, isError: false, error: null },
    leave: { mutate: vi.fn(), isPending: false, isError: false, error: null },
  }),
}));

vi.mock("../components/Composer", () => ({ default: () => null }));
vi.mock("../components/PostList", () => ({ default: () => null }));

function renderWithError(error: unknown) {
  const refetch = vi.fn();
  mockUseCommunity.mockReturnValue({
    isLoading: false,
    isError: true,
    data: undefined,
    error,
    refetch,
  });

  render(
    <MemoryRouter initialEntries={["/c/demo"]}>
      <Routes>
        <Route path="/c/:slug" element={<CommunityPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return refetch;
}

describe("CommunityPage error state", () => {
  it("shows the server error with a Try again button for a 500, not 'not found'", () => {
    const refetch = renderWithError(
      new ApiError(500, "The server had a problem. Try again in a moment."),
    );

    expect(screen.queryByText(/Community not found/)).toBeNull();
    expect(
      screen.getByText("The server had a problem. Try again in a moment.", { exact: false }),
    ).toBeInTheDocument();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("shows 'not found' with the browse link for a 404", () => {
    renderWithError(new ApiError(404, "Community not found"));

    expect(screen.getByText(/Community not found/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse communities" })).toHaveAttribute(
      "href",
      "/communities",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows a connection message with a Try again button for a network failure", () => {
    const refetch = renderWithError(new TypeError("Failed to fetch"));

    expect(screen.queryByText(/Community not found/)).toBeNull();
    expect(screen.getByText(/Couldn't reach the server/)).toBeInTheDocument();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
