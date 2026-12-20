import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SuggestedPersonDTO } from "@commune/shared";
import SuggestedPeople from "./SuggestedPeople";

const state = vi.hoisted(() => ({ user: { id: "me" } as { id: string } | null }));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: state.user }) }));

const person = (n: number, extra: Partial<SuggestedPersonDTO> = {}): SuggestedPersonDTO => ({
  id: `p${n}`,
  username: `person${n}`,
  bio: `bio ${n}`,
  avatarUrl: null,
  plus: false,
  followedByMe: false,
  followsYou: false,
  mutualCount: 0,
  ...extra,
});

let suggestions: SuggestedPersonDTO[];
let calls: { url: string; method: string }[];

function fetchStub(failList = false) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method });
    const json = (body: unknown, status = 200) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    if (url.includes("/users/suggestions")) {
      return failList ? json({ error: "boom" }, 500) : json({ items: suggestions });
    }
    const m = /\/users\/([^/]+)\/follow$/.exec(url);
    if (m && method === "POST") {
      const followed = suggestions.find((p) => p.username === decodeURIComponent(m[1]!))!;
      // The server forgets this person, so the next list does not hold them.
      suggestions = suggestions.filter((p) => p !== followed);
      return json({ id: followed.id, username: followed.username, followedByMe: true });
    }
    return json({}, 404);
  });
}

function view() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SuggestedPeople />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.user = { id: "me" };
  calls = [];
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("SuggestedPeople", () => {
  it("shows the people with why they are suggested", async () => {
    suggestions = [person(1, { mutualCount: 2 }), person(2, { followsYou: true }), person(3)];
    vi.stubGlobal("fetch", fetchStub());
    view();
    expect(await screen.findByText("@person1")).toBeInTheDocument();
    expect(screen.getByText("Followed by 2 people you follow")).toBeInTheDocument();
    expect(screen.getByText("Follows you")).toBeInTheDocument();
  });

  it("removes a person once you follow them, without a reload", async () => {
    suggestions = [person(1), person(2)];
    vi.stubGlobal("fetch", fetchStub());
    view();
    await userEvent.click(await screen.findByRole("button", { name: "Follow @person1" }));
    await waitFor(() => expect(screen.queryByText("@person1")).not.toBeInTheDocument());
    expect(screen.getByText("@person2")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/users/person1/follow"))).toBe(
      true,
    );
  });

  it("dismisses a person and remembers it for the session", async () => {
    suggestions = [person(1), person(2)];
    vi.stubGlobal("fetch", fetchStub());
    const first = view();
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss @person1" }));
    expect(screen.queryByText("@person1")).not.toBeInTheDocument();
    first.unmount();

    view();
    expect(await screen.findByText("@person2")).toBeInTheDocument();
    expect(screen.queryByText("@person1")).not.toBeInTheDocument();
  });

  it("shows nothing when there is nobody to suggest", async () => {
    suggestions = [];
    vi.stubGlobal("fetch", fetchStub());
    const { container } = view();
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("shows nothing when the request fails", async () => {
    suggestions = [];
    vi.stubGlobal("fetch", fetchStub(true));
    const { container } = view();
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("does not ask for suggestions when signed out", () => {
    state.user = null;
    suggestions = [person(1)];
    vi.stubGlobal("fetch", fetchStub());
    const { container } = view();
    expect(container).toBeEmptyDOMElement();
    expect(calls).toHaveLength(0);
  });

  it("names the card for screen readers", async () => {
    suggestions = [person(1)];
    vi.stubGlobal("fetch", fetchStub());
    view();
    await screen.findByText("@person1");
    const card = screen.getByRole("region", { name: "Who to follow" });
    expect(within(card).getByText("@person1")).toBeInTheDocument();
  });
});
