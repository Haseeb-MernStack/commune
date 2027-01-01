import { act, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AuthResponse } from "@commune/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "./auth";
import { RealtimeProvider } from "./realtime";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  bootSession: vi.fn(),
  handlers: null as null | { onNotification: () => void },
}));

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: h.api,
  bootSession: h.bootSession,
}));

vi.mock("../lib/realtime", () => ({
  realtimeEnabled: true,
  isRealtimeConnected: vi.fn(() => false),
  startRealtime: vi.fn((handlers: { onNotification: () => void }) => {
    h.handlers = handlers;
  }),
  stopRealtime: vi.fn(),
}));

vi.mock("../lib/sound", () => ({
  isViewingConversation: vi.fn(() => false),
  playSound: vi.fn(),
}));

function UnrelatedConsumer({ onRender }: { onRender: () => void }) {
  onRender();
  return <div>Unrelated consumer</div>;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.handlers = null;
  h.api.mockReset().mockRejectedValue(new Error("Unexpected API request"));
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

describe("RealtimeProvider render behaviour", () => {
  it("does not re-render unrelated consumers when a notification arrives", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    let renderCount = 0;

    render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <RealtimeProvider>
            <UnrelatedConsumer onRender={() => renderCount++} />
          </RealtimeProvider>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(h.handlers).not.toBeNull();
    });

    const rendersBeforeNotification = renderCount;
    expect(rendersBeforeNotification).toBe(1);

    act(() => {
      h.handlers!.onNotification();
    });

    expect(renderCount).toBe(rendersBeforeNotification);
  });
});
