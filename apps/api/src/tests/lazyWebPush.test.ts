import { describe, expect, it, vi } from "vitest";

const loads = vi.hoisted(() => ({ count: 0 }));
vi.mock("web-push", () => {
  loads.count += 1; // the factory only runs when something imports the module
  return { default: { setVapidDetails: vi.fn(), sendNotification: vi.fn() } };
});

describe("web-push is loaded on first use", () => {
  it("is not loaded when the app starts, and is loaded by the first send", async () => {
    const { createApp } = await import("../app.js");
    createApp();
    expect(loads.count).toBe(0);

    const { env } = await import("../config/env.js");
    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = "pub";
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = "priv";
    const { PushSubscription } = await import("../models/PushSubscription.js");
    vi.spyOn(PushSubscription, "find").mockReturnValue({
      lean: () => Promise.resolve([]),
    } as never);

    const { pushToUser } = await import("../services/pushService.js");
    await pushToUser("507f1f77bcf86cd799439011", "test", {
      title: "t",
      body: "b",
      url: "/",
      tag: "x",
    });
    expect(loads.count).toBe(1);

    (env as { VAPID_PUBLIC_KEY?: string }).VAPID_PUBLIC_KEY = undefined;
    (env as { VAPID_PRIVATE_KEY?: string }).VAPID_PRIVATE_KEY = undefined;
  });
});
