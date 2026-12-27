import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { AuthResponse, Page, PostDTO } from "@commune/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../store/auth";
import { expectRenderBudget, resetRenderCounts } from "../test/renderBudget";
import FeedPage from "./FeedPage";

// Render budgets for the feed. A failure here means a change made the feed render more (or less)
// than before: see "Render budgets" in docs/TESTING.md before changing a number.

const h = vi.hoisted(() => ({ api: vi.fn(), bootSession: vi.fn() }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: h.api,
  bootSession: h.bootSession,
}));

vi.mock("../components/PostCard", async (original) => {
  const { countRenders } = await import("../test/renderBudget");
  const { default: PostCard } = await original<typeof import("../components/PostCard")>();
  return { default: countRenders(PostCard, ({ post }) => `PostCard ${post.id}`) };
});
vi.mock("../components/PostList", async (original) => {
  const { countRenders } = await import("../test/renderBudget");
  const { default: PostList } = await original<typeof import("../components/PostList")>();
  return { default: countRenders(PostList, "PostList") };
});
vi.mock("../components/Composer", async (original) => {
  const { countRenders } = await import("../test/renderBudget");
  const { default: Composer } = await original<typeof import("../components/Composer")>();
  return { default: countRenders(Composer, "Composer") };
});

const PAGE_SIZE = 20;

const makePost = (n: number): PostDTO => ({
  id: `p${n}`,
  content: `Post number ${n}`,
  imageUrl: null,
  author: { id: "a1", username: "ada", avatarUrl: null, plus: false },
  likeCount: 0,
  commentCount: 0,
  likedByMe: false,
  bookmarkedByMe: false,
  community: null,
  priceCents: null,
  locked: false,
  premiumContent: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  editedAt: null,
});

/** Posts p1 to p20 on the first page, p21 to p40 on the second. */
const makePage = (first: number, nextCursor: string | null): Page<PostDTO> => ({
  items: Array.from({ length: PAGE_SIZE }, (_, i) => makePost(first + i)),
  nextCursor,
});

function serve(path: string): Promise<unknown> {
  const like = /^\/posts\/p(\d+)\/like$/.exec(path);
  if (like) return Promise.resolve({ ...makePost(Number(like[1])), likedByMe: true, likeCount: 1 });
  const url = new URL(path, "http://localhost");
  if (url.pathname !== "/posts") return Promise.reject(new Error(`Unexpected request: ${path}`));
  return Promise.resolve(url.searchParams.has("cursor") ? makePage(21, null) : makePage(1, "p20"));
}

/**
 * Holds back the server's next answer until `release` is called. The page then always shows its
 * waiting state first, as it does on a real network, and the counts do not depend on timing.
 */
function holdNextAnswer() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  h.api.mockImplementationOnce((path: string) => gate.then(() => serve(path)));
  return () => release();
}

/** Lets pending requests and timers finish, so late renders are counted too. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

/** Shows the feed with 20 posts, waits until it is quiet and starts counting from zero. */
async function openFeed() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AuthProvider>
          <FeedPage />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("Post number 20");
  await settle();
  expect(screen.getAllByRole("article")).toHaveLength(PAGE_SIZE);
  resetRenderCounts();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.api.mockReset().mockImplementation(serve);
  h.bootSession.mockReset().mockResolvedValue({
    accessToken: "token",
    user: {
      id: "me",
      username: "grace",
      avatarUrl: null,
      plus: false,
      role: "user",
      emailVerified: true,
    },
  } as unknown as AuthResponse);
});

describe("feed render budgets", () => {
  it("re-renders only the liked card when a post is liked", async () => {
    const user = userEvent.setup();
    await openFeed();
    const release = holdNextAnswer();

    const card = screen.getByText("Post number 7").closest("article")!;
    await user.click(within(card).getByRole("button", { name: "Like, 0 likes" }));
    await within(card).findByRole("button", { name: "Unlike, 1 like" });
    await settle();
    release();
    await settle();

    // The liked card follows the like from the tap to the server's answer. Its parent renders once,
    // for the new like count, and the composer once because it shares a parent with the list.
    expectRenderBudget("liking one post", { "PostCard p7": 5, PostList: 1, Composer: 1 });
  });

  it("does not re-render the cards when typing in the composer", async () => {
    const user = userEvent.setup();
    await openFeed();

    const box = screen.getByRole("textbox", { name: "Write a post" });
    await user.type(box, "Hello");
    await settle();

    expect(box).toHaveValue("Hello");
    // Once for each character.
    expectRenderBudget("typing 5 characters in the composer", { Composer: 5 });
  });

  it("does not re-render the earlier cards when a new page of posts loads", async () => {
    const user = userEvent.setup();
    await openFeed();
    const release = holdNextAnswer();

    await user.click(screen.getByRole("button", { name: "Load more" }));
    await settle();
    release();
    await screen.findByText("Post number 40");
    await settle();

    expect(screen.getAllByRole("article")).toHaveLength(2 * PAGE_SIZE);
    const newCards = Object.fromEntries(
      makePage(21, null).items.map((post) => [`PostCard ${post.id}`, 1]),
    );
    // Twice for the list and the composer: when loading starts and when the posts arrive.
    expectRenderBudget("loading the second page", { PostList: 2, Composer: 2, ...newCards });
  });
});
