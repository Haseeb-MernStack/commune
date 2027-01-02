import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setBadgeCount, setBaseTitle } from "./badge";
import { PAGE_TITLE_MAX, pageTitle, usePageTitle } from "./pageTitle";

function Page({ name }: { name: string | null }) {
  usePageTitle(name);
  const navigate = useNavigate();
  return <button onClick={() => navigate("/posts/b")}>next</button>;
}

function renderAt(name: string | null) {
  return render(
    <MemoryRouter initialEntries={["/posts/a"]}>
      <Routes>
        <Route path="/posts/:id" element={<Page name={name} />} />
        <Route path="/" element={<p>home</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  setBadgeCount(0);
  setBaseTitle("Post · Commune");
});

afterEach(() => {
  setBadgeCount(0);
});

describe("pageTitle", () => {
  it("adds the site name and keeps the name on one line", () => {
    expect(pageTitle("  Post by\n@sam ")).toBe("Post by @sam · Commune");
  });

  it("cuts a long name with an ellipsis", () => {
    const title = pageTitle("x".repeat(200));
    expect(title).toBe(`${"x".repeat(PAGE_TITLE_MAX - 1)}… · Commune`);
  });

  it("does not split an emoji when cutting", () => {
    const title = pageTitle("😀".repeat(PAGE_TITLE_MAX + 5));
    expect(title).toBe(`${"😀".repeat(PAGE_TITLE_MAX - 1)}… · Commune`);
  });
});

describe("usePageTitle", () => {
  it("sets the page's title and restores the previous one when it goes away", () => {
    const { unmount } = renderAt("Post by @sam");
    expect(document.title).toBe("Post by @sam · Commune");
    unmount();
    expect(document.title).toBe("Post · Commune");
  });

  it("keeps the route title while the name is not known yet", () => {
    renderAt(null);
    expect(document.title).toBe("Post · Commune");
  });

  it("keeps the unread count in front of the page's title", () => {
    renderAt("Post by @sam");
    act(() => setBadgeCount(3));
    expect(document.title).toBe("(3) Post by @sam · Commune");
  });

  it("applies the title again after the route title changes on a new path", () => {
    renderAt("Post by @sam");
    act(() => {
      // What RouteMeta does when the path changes, before the page's effect runs.
      setBaseTitle("Post · Commune");
      screen.getByRole("button", { name: "next" }).click();
    });
    expect(document.title).toBe("Post by @sam · Commune");
  });
});
