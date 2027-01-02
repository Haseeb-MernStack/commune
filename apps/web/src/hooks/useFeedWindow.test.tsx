import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Page, PostDTO } from "@commune/shared";
import { MAX_PAGES } from "../lib/postWindow";
import { useFeed } from "./usePosts";

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: h.api,
}));

const TOTAL = 400;
/** Post n, where 1 is the oldest. Ids sort as numbers, so string compare is enough here. */
const idOf = (n: number) => String(n).padStart(5, "0");
const post = (n: number) => ({ id: idOf(n), content: `post ${n}` }) as unknown as PostDTO;

/** The API's behaviour for cursor and after, over TOTAL posts, newest first. */
function serve(path: string): Page<PostDTO> {
  const q = new URLSearchParams(path.split("?")[1]);
  const limit = Number(q.get("limit") ?? 20);
  const cursor = q.get("cursor");
  const after = q.get("after");
  if (after) {
    const newer = [];
    for (let n = Number(after) + 1; n <= TOTAL && newer.length < limit + 1; n++) newer.push(n);
    const hasMore = newer.length > limit;
    const items = (hasMore ? newer.slice(0, limit) : newer).reverse();
    return {
      items: items.map(post),
      nextCursor: idOf(items[items.length - 1]!),
      previousCursor: hasMore ? idOf(items[0]!) : null,
    };
  }
  const start = cursor ? Number(cursor) - 1 : TOTAL;
  const items: number[] = [];
  for (let n = start; n >= 1 && items.length < limit; n--) items.push(n);
  const last = items[items.length - 1]!;
  return {
    items: items.map(post),
    nextCursor: last > 1 ? idOf(last) : null,
    previousCursor: cursor ? idOf(items[0]!) : null,
  };
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useFeed("all"), { wrapper });
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation((path: string) => Promise.resolve(serve(path)));
});

describe("feed memory window", () => {
  it("never holds more than the maximum number of pages while scrolling down", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    for (let i = 0; i < 25; i++) {
      await act(async () => {
        await result.current.fetchNextPage();
      });
      expect(result.current.data!.pages.length).toBeLessThanOrEqual(MAX_PAGES);
    }
    const pages = result.current.data!.pages;
    expect(pages).toHaveLength(MAX_PAGES);
    // Posts stay in order, with no gaps or repeats across the window.
    const ids = pages.flatMap((p) => p.items.map((x) => Number(x.id)));
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i < ids.length; i++) expect(ids[i - 1]! - ids[i]!).toBe(1);
    // The newest posts were dropped from memory.
    expect(ids[0]).toBeLessThan(TOTAL);
    expect(result.current.hasPreviousPage).toBe(true);
  });

  it("brings the dropped pages back when scrolling up, and drops the bottom instead", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    for (let i = 0; i < 14; i++) {
      await act(async () => {
        await result.current.fetchNextPage();
      });
    }
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    const before = result.current.data!.pages.flatMap((p) => p.items.map((x) => Number(x.id)));
    h.api.mockClear();

    await act(async () => {
      await result.current.fetchPreviousPage();
    });

    expect(h.api).toHaveBeenCalledTimes(1);
    expect(String(h.api.mock.calls[0]![0])).toContain(`after=${idOf(before[0]!)}`);
    await waitFor(() =>
      expect(result.current.data!.pages[0]!.items[0]!.id).toBe(idOf(before[0]! + 20)),
    );
    const after = result.current.data!.pages.flatMap((p) => p.items.map((x) => Number(x.id)));
    expect(result.current.data!.pages.length).toBeLessThanOrEqual(MAX_PAGES);
    // 20 newer posts now sit on top of what was the top, in order and without a gap.
    expect(after.slice(0, 20)).toEqual(Array.from({ length: 20 }, (_, i) => before[0]! + 20 - i));
    expect(after[20]).toBe(before[0]);
    // The window keeps its size: the oldest page was dropped to make room.
    expect(after).toHaveLength(before.length);
    expect(result.current.hasNextPage).toBe(true);
  });

  it("has nothing above the first page until pages are dropped", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(result.current.hasPreviousPage).toBe(false);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(result.current.hasPreviousPage).toBe(false);
  });
});
