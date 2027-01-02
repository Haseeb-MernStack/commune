import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBillingPortal, useUpgrade } from "./useBilling";
import { useCheckout } from "./usePayments";

const h = vi.hoisted(() => ({ api: vi.fn(), assign: vi.fn() }));
vi.mock("../lib/api", () => ({ api: h.api }));

beforeEach(() => {
  // jsdom cannot navigate, and its location.assign cannot be replaced on its own.
  const { protocol, origin } = window.location;
  vi.stubGlobal("location", { protocol, origin, assign: h.assign });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function useUpgradeButton() {
  const { mutate, isSuccess, error } = useUpgrade();
  return { press: () => mutate(), isSuccess, error };
}
function usePortalButton() {
  const { mutate, isSuccess, error } = useBillingPortal();
  return { press: () => mutate(), isSuccess, error };
}
function useUnlockButton() {
  const { mutate, isSuccess, error } = useCheckout();
  return { press: () => mutate("p1"), isSuccess, error };
}

describe.each([
  { name: "useUpgrade", useButton: useUpgradeButton, path: "/billing/checkout" },
  { name: "useBillingPortal", useButton: usePortalButton, path: "/billing/portal" },
  { name: "useCheckout", useButton: useUnlockButton, path: "/posts/p1/checkout" },
])("$name", ({ useButton, path }) => {
  const start = (url: string) => {
    h.api.mockResolvedValueOnce({ url });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useButton(), { wrapper });
    act(() => result.current.press());
    return result;
  };

  it("opens the page of the payment provider", async () => {
    const url = "https://shop.lemonsqueezy.com/checkout/custom/abc";
    const result = start(url);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(h.api).toHaveBeenCalledWith(path, { method: "POST" });
    expect(h.assign).toHaveBeenCalledExactlyOnceWith(url);
  });

  it.each([
    "javascript:alert(1)",
    "http://shop.lemonsqueezy.com/checkout",
    "https://lemonsqueezy.com.evil.example/checkout",
  ])("stays on the page and reports an error for %s", async (url) => {
    const result = start(url);
    await waitFor(() => expect(result.current.error?.message).toMatch(/unexpected address/));
    expect(h.assign).not.toHaveBeenCalled();
  });
});
