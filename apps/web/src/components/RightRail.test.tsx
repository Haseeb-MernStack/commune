import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuggestedPeople from "./SuggestedPeople";
import RightRail from "./RightRail";

const state = vi.hoisted(() => ({ user: { id: "me" } as { id: string } | null }));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: state.user }) }));

function createMatchMediaController(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: "(min-width: 1100px)",
    onchange: null,
    addEventListener: vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === "change") listeners.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === "change") listeners.delete(cb);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;

  const setMatches = (next: boolean) => {
    matches = next;
    const event = { matches: next, media: mql.media } as MediaQueryListEvent;
    for (const cb of listeners) cb(event);
  };

  return { mql, setMatches };
}

function createFetchStub() {
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/users/suggestions")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [
              {
                id: "p1",
                username: "ada",
                bio: "",
                avatarUrl: null,
                plus: false,
                followedByMe: false,
                followsYou: false,
                mutualCount: 0,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/news")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([
            {
              id: "n1",
              title: "Headline 1",
              link: "https://example.com/1",
              source: "BBC",
              publishedAt: new Date().toISOString(),
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
}

function renderWithProviders(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("RightRail", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    state.user = { id: "me" };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.matchMedia = originalMatchMedia;
    vi.clearAllMocks();
  });

  it("does not request /news or /users/suggestions or poll news below the right-rail breakpoint", async () => {
    vi.useFakeTimers();
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);
    const fetchSpy = createFetchStub();
    vi.stubGlobal("fetch", fetchSpy);

    const { container } = renderWithProviders(<RightRail />);
    expect(container).toBeEmptyDOMElement();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });

    const urls = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(urls.some((u) => u.includes("/news"))).toBe(false);
    expect(urls.some((u) => u.includes("/users/suggestions"))).toBe(false);
  });

  it("loads both panels when widened from mobile and stops news polling when narrowed again", async () => {
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);
    const fetchSpy = createFetchStub();
    vi.stubGlobal("fetch", fetchSpy);

    renderWithProviders(<RightRail />);
    expect(fetchSpy).not.toHaveBeenCalled();

    act(() => {
      mm.setMatches(true);
    });

    await waitFor(() => {
      expect(screen.getByText("@ada")).toBeInTheDocument();
      expect(screen.getByText("Headline 1")).toBeInTheDocument();
    });

    vi.useFakeTimers();
    const callsBeforeShrink = fetchSpy.mock.calls.length;
    await act(async () => {
      mm.setMatches(false);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(fetchSpy.mock.calls.length).toBe(callsBeforeShrink);
  });

  it("renders and loads both panels immediately on desktop width without inline fallback affecting narrow screens", async () => {
    const desktop = createMatchMediaController(true);
    window.matchMedia = vi.fn(() => desktop.mql);
    const fetchSpy = createFetchStub();
    vi.stubGlobal("fetch", fetchSpy);

    renderWithProviders(<RightRail />);
    expect(
      screen.getByRole("complementary", { name: "Suggestions, news and links" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(screen.getByText("@ada")).toBeInTheDocument();
      expect(screen.getByText("Headline 1")).toBeInTheDocument();
    });

    const mobile = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mobile.mql);
    renderWithProviders(<SuggestedPeople className="suggest-inline" />);
    await waitFor(() => {
      expect(screen.getAllByText("@ada").length).toBeGreaterThanOrEqual(2);
    });
  });
});
