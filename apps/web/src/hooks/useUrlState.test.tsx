import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { useUrlState } from "./useUrlState";

const TABS = ["latest", "trending"] as const;

function renderTab(url: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={["/start", url]} initialIndex={1}>
      {children}
    </MemoryRouter>
  );
  return renderHook(
    () => {
      const [tab, setTab] = useUrlState("tab", TABS, "latest");
      return {
        tab,
        setTab,
        location: useLocation(),
        type: useNavigationType(),
        navigate: useNavigate(),
      };
    },
    { wrapper },
  );
}

type Result = ReturnType<typeof renderTab>["result"];
const url = (result: Result) => result.current.location.pathname + result.current.location.search;
const back = (result: Result) => act(() => void result.current.navigate(-1));

describe("useUrlState", () => {
  it("reads a valid value from the URL", () => {
    const { result } = renderTab("/explore?tab=trending");
    expect(result.current.tab).toBe("trending");
  });

  it("falls back when the parameter is missing", () => {
    const { result } = renderTab("/explore");
    expect(result.current.tab).toBe("latest");
  });

  it.each(["nonsense", "", "TRENDING", "%3Cscript%3E"])("falls back for %j", (value) => {
    const { result } = renderTab(`/explore?tab=${value}`);
    expect(result.current.tab).toBe("latest");
  });

  it("pushes by default, so Back returns to the previous value", () => {
    const { result } = renderTab("/explore");

    act(() => result.current.setTab("trending"));
    expect(url(result)).toBe("/explore?tab=trending");
    expect(result.current.type).toBe("PUSH");

    back(result);
    expect(result.current.tab).toBe("latest");
    expect(url(result)).toBe("/explore");
  });

  it("replaces when asked, so Back skips the change", () => {
    const { result } = renderTab("/explore");

    act(() => result.current.setTab("trending", { replace: true }));
    expect(result.current.tab).toBe("trending");
    expect(result.current.type).toBe("REPLACE");

    back(result);
    expect(url(result)).toBe("/start");
  });

  it("leaves the default out of the URL and keeps other parameters", () => {
    const { result } = renderTab("/search?q=ada&tab=trending");
    act(() => result.current.setTab("latest"));
    expect(url(result)).toBe("/search?q=ada");
  });

  it("does nothing when the value is already selected", () => {
    const { result } = renderTab("/explore?tab=trending");
    const before = result.current.location.key;
    act(() => result.current.setTab("trending"));
    expect(result.current.location.key).toBe(before);
  });

  it("tidies an unknown value without adding a history entry", () => {
    const { result } = renderTab("/explore?tab=nonsense");
    act(() => result.current.setTab("latest"));
    expect(url(result)).toBe("/explore");
    expect(result.current.type).toBe("REPLACE");
  });

  it("keeps the setter identity, and the latest parameters, across URL changes", () => {
    const { result } = renderTab("/explore");
    const setTab = result.current.setTab;

    act(() => void result.current.navigate("/explore?ref=docs"));
    expect(result.current.setTab).toBe(setTab);

    act(() => setTab("trending"));
    expect(url(result)).toBe("/explore?ref=docs&tab=trending");
  });

  it("asks ScrollRestorer to stay in place", () => {
    const { result } = renderTab("/explore");
    act(() => result.current.setTab("trending"));
    expect(result.current.location.state).toEqual({ keepScroll: true });
  });
});
