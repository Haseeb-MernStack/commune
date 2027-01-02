import crypto from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

// Provider configuration must exist before the config module is first imported.
vi.hoisted(() => {
  process.env.LEMONSQUEEZY_API_KEY = "ls_key";
  process.env.LEMONSQUEEZY_STORE_ID = "111";
  process.env.LEMONSQUEEZY_VARIANT_ID = "222";
  process.env.LEMONSQUEEZY_PLUS_VARIANT_ID = "333";
  process.env.LEMONSQUEEZY_WEBHOOK_SECRET = "whsec_test";
});

import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { Subscription } from "../models/Subscription.js";
import { User } from "../models/User.js";
import { RENEWAL_GRACE_MS } from "../utils/plan.js";
import { signAccessToken } from "../utils/tokens.js";

const app = createApp();
const USER = new mongoose.Types.ObjectId().toString();
const USER_ID = new mongoose.Types.ObjectId(USER);
const auth = { Authorization: `Bearer ${signAccessToken(USER)}` };
const chain = (value: unknown) => ({ select: () => ({ lean: () => Promise.resolve(value) }) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sign = (raw: string) => crypto.createHmac("sha256", "whsec_test").update(raw).digest("hex");

function send(payload: unknown) {
  const raw = JSON.stringify(payload);
  return request(app)
    .post("/api/webhooks/lemonsqueezy")
    .set("Content-Type", "application/json")
    .set("X-Signature", sign(raw))
    .send(raw);
}

const subscriptionEvent = (
  name: string,
  attributes: Record<string, unknown> = {},
  custom: Record<string, unknown> | null = { user_id: USER },
) => ({
  meta: { event_name: name, custom_data: custom },
  data: {
    id: "sub_77",
    type: "subscriptions",
    attributes: {
      status: "active",
      cancelled: false,
      customer_id: 555,
      renews_at: "2030-02-01T00:00:00.000Z",
      ends_at: null,
      updated_at: "2030-01-01T00:00:00.000Z",
      ...attributes,
    },
  },
});

function spies(existing: unknown = null) {
  vi.spyOn(Subscription, "findOne").mockReturnValue(chain(existing) as never);
  const upsert = vi.spyOn(Subscription, "findOneAndUpdate").mockResolvedValue({} as never);
  const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
  return { upsert, user };
}

/** The filter the webhook writes with for a live snapshot of sub_77 updated on 2030-01-01. */
const upsertFilter = {
  $or: [
    {
      providerSubscriptionId: "sub_77",
      providerUpdatedAt: { $not: { $gt: new Date("2030-01-01T00:00:00.000Z") } },
    },
    {
      user: USER_ID,
      providerSubscriptionId: { $ne: "sub_77" },
      $or: [{ cancelled: true }, { status: { $in: ["cancelled", "expired"] } }],
    },
    { user: USER_ID, providerUpdatedAt: { $not: { $gt: new Date("2030-01-01T00:00:00.000Z") } } },
  ],
};

/** Evaluates the parts of a Mongo filter the webhook uses against one in-memory row. */
function matches(row: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  const same = (a: unknown, b: unknown) =>
    a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : String(a) === String(b);
  return Object.entries(filter).every(([key, cond]) => {
    if (key === "$or") return (cond as Record<string, unknown>[]).some((f) => matches(row, f));
    const actual = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !("getTime" in cond)) {
      const op = cond as Record<string, unknown>;
      if ("$ne" in op) return !same(actual, op.$ne);
      if ("$in" in op) return (op.$in as unknown[]).some((v) => same(actual, v));
      if ("$not" in op) {
        const gt = (op.$not as { $gt: Date }).$gt;
        return !(actual instanceof Date && actual.getTime() > gt.getTime());
      }
    }
    return same(actual, cond);
  });
}

/** An in-memory stand-in for the subscriptions collection, with the webhook's unique indexes. */
function fakeStore(initial: Record<string, unknown> | null) {
  const store: { row: Record<string, unknown> | null } = { row: initial };
  vi.spyOn(Subscription, "findOne").mockImplementation(((filter: Record<string, unknown>) =>
    chain(store.row && matches(store.row, filter) ? store.row : null)) as never);
  vi.spyOn(Subscription, "findOneAndUpdate").mockImplementation(((
    filter: Record<string, unknown>,
    update: { $set: Record<string, unknown> },
  ) => {
    if (!store.row) {
      store.row = { ...update.$set };
      return Promise.resolve({});
    }
    if (matches(store.row, filter)) {
      store.row = { ...store.row, ...update.$set };
      return Promise.resolve({});
    }
    return Promise.reject(Object.assign(new Error("E11000 duplicate key"), { code: 11000 }));
  }) as never);
  return store;
}

const plusUntilOf = (user: ReturnType<typeof spies>["user"]) =>
  (user.mock.calls[0] as unknown as [unknown, { $set: { plusUntil: Date } }])[1].$set.plusUntil;

describe("subscription webhooks", () => {
  it("activates Plus until the renewal date plus a grace period", async () => {
    const { upsert, user } = spies();
    const res = await send(subscriptionEvent("subscription_created"));
    expect(res.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      upsertFilter,
      {
        $set: expect.objectContaining({
          user: USER_ID,
          providerSubscriptionId: "sub_77",
          provider: "lemonsqueezy",
          status: "active",
        }),
      },
      { upsert: true },
    );
    expect(user).toHaveBeenCalledWith({ _id: USER_ID }, expect.anything());
    expect(plusUntilOf(user).getTime()).toBe(Date.parse("2030-02-01T00:00:00Z") + RENEWAL_GRACE_MS);
  });

  it("records a re-subscription on the cancelled row, not a second row", async () => {
    // One row per user, as the unique index on `user` enforces.
    let row: Record<string, unknown> = {
      user: USER_ID,
      providerSubscriptionId: "sub_old",
      providerUpdatedAt: new Date("2030-01-15T00:00:00.000Z"),
      status: "cancelled",
      cancelled: true,
    };
    const sameRow = (cond: Record<string, unknown>) =>
      ("providerSubscriptionId" in cond &&
        cond.providerSubscriptionId === row.providerSubscriptionId) ||
      ("user" in cond && String(cond.user) === String(row.user));
    vi.spyOn(Subscription, "findOne").mockImplementation(((filter: Record<string, unknown>) =>
      chain(sameRow(filter) ? row : null)) as never);
    vi.spyOn(Subscription, "findOneAndUpdate").mockImplementation(((
      filter: { $or?: Record<string, unknown>[] } & Record<string, unknown>,
      update: { $set: Record<string, unknown> },
    ) => {
      const conditions = filter.$or ?? [filter];
      if (conditions.some(sameRow)) {
        row = { ...row, ...update.$set };
        return Promise.resolve({});
      }
      if (row)
        return Promise.reject(Object.assign(new Error("E11000 duplicate key"), { code: 11000 }));
      row = { ...update.$set };
      return Promise.resolve({});
    }) as never);
    const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);

    const res = await send(
      subscriptionEvent("subscription_created", {
        updated_at: "2030-03-01T00:00:00.000Z",
      }),
    );
    expect(res.status).toBe(200);
    expect(row.providerSubscriptionId).toBe("sub_77");
    expect(row.status).toBe("active");
    expect(plusUntilOf(user).getTime()).toBe(Date.parse("2030-02-01T00:00:00Z") + RENEWAL_GRACE_MS);
  });

  it("ignores an event for an older subscription when the stored row is newer", async () => {
    const store = fakeStore({
      user: USER_ID,
      providerSubscriptionId: "sub_new",
      providerUpdatedAt: new Date("2030-03-01T00:00:00.000Z"),
      status: "active",
      cancelled: false,
    });
    const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const payload = subscriptionEvent("subscription_updated");
    payload.data.id = "sub_old";
    const res = await send(payload);
    expect(res.status).toBe(200);
    expect(store.row?.providerSubscriptionId).toBe("sub_new");
    expect(user).not.toHaveBeenCalled();
  });

  it("records a new subscription over a stored row that has an older, ended date", async () => {
    const store = fakeStore({
      user: USER_ID,
      providerSubscriptionId: "sub_old",
      providerUpdatedAt: new Date("2030-03-01T00:00:00.000Z"),
      status: "cancelled",
      cancelled: true,
    });
    const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await send(subscriptionEvent("subscription_created"));
    expect(res.status).toBe(200);
    expect(store.row?.providerSubscriptionId).toBe("sub_77");
    expect(plusUntilOf(user).getTime()).toBe(Date.parse("2030-02-01T00:00:00Z") + RENEWAL_GRACE_MS);
  });

  it("applies a live snapshot over a legacy row that has no providerUpdatedAt", async () => {
    const store = fakeStore({
      user: USER_ID,
      providerSubscriptionId: "sub_old",
      status: "active",
      cancelled: false,
    });
    const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const res = await send(subscriptionEvent("subscription_created"));
    expect(res.status).toBe(200);
    expect(store.row?.providerSubscriptionId).toBe("sub_77");
    expect(user).toHaveBeenCalled();
  });

  it("keeps access to the end of the period after a cancellation", async () => {
    const { user } = spies();
    await send(
      subscriptionEvent("subscription_cancelled", {
        status: "cancelled",
        cancelled: true,
        ends_at: "2030-02-01T00:00:00.000Z",
      }),
    );
    expect(plusUntilOf(user).getTime()).toBe(Date.parse("2030-02-01T00:00:00Z"));
  });

  it("removes access when the subscription expires", async () => {
    const { user } = spies();
    const before = Date.now();
    await send(subscriptionEvent("subscription_expired", { status: "expired" }));
    expect(plusUntilOf(user).getTime()).toBeGreaterThanOrEqual(before);
    expect(plusUntilOf(user).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("ignores a snapshot older than the one already stored", async () => {
    const { upsert, user } = spies({ providerUpdatedAt: new Date("2031-01-01T00:00:00Z") });
    const res = await send(subscriptionEvent("subscription_updated"));
    expect(res.status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
    expect(user).not.toHaveBeenCalled();
  });

  it("does nothing for a subscription with no user id, but still answers 200", async () => {
    const { upsert, user } = spies();
    const res = await send(subscriptionEvent("subscription_created", {}, null));
    expect(res.status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
    expect(user).not.toHaveBeenCalled();
  });

  it("ignores subscription payment (invoice) events", async () => {
    const { upsert, user } = spies();
    const payload = subscriptionEvent("subscription_payment_success");
    payload.data.type = "subscription-invoices";
    expect((await send(payload)).status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
    expect(user).not.toHaveBeenCalled();
  });
});

describe("Plus checkout and portal with Lemon Squeezy", () => {
  it("creates a checkout for the Plus variant, tied to the user", async () => {
    vi.spyOn(User, "findById").mockReturnValue(
      chain({ email: "sam@example.com", plusUntil: null }) as never,
    );
    vi.spyOn(Subscription, "findOne").mockReturnValue(chain(null) as never);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        data: { attributes: { url: "https://shop.lemonsqueezy.com/checkout/plus" } },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app).post("/api/billing/checkout").set(auth);
    expect(res.status).toBe(200);
    expect(res.body.url).toBe("https://shop.lemonsqueezy.com/checkout/plus");

    const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    const body = JSON.parse(init.body) as {
      data: {
        attributes: { custom_price?: number; checkout_data: { custom: Record<string, string> } };
        relationships: { variant: { data: { id: string } } };
      };
    };
    expect(body.data.relationships.variant.data.id).toBe("333");
    expect(body.data.attributes.custom_price).toBeUndefined();
    expect(body.data.attributes.checkout_data.custom).toEqual({ user_id: USER, plan: "plus" });
  });

  it("returns a fresh customer portal link", async () => {
    vi.spyOn(Subscription, "findOne").mockReturnValue(
      chain({ provider: "lemonsqueezy", providerSubscriptionId: "sub_77" }) as never,
    );
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: { attributes: { urls: { customer_portal: "https://portal.example/x" } } },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app).post("/api/billing/portal").set(auth);
    expect(res.status).toBe(200);
    expect(res.body.url).toBe("https://portal.example/x");
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      "https://api.lemonsqueezy.com/v1/subscriptions/sub_77",
    );
  });

  it("returns 502 without leaking provider details when checkout fails", async () => {
    vi.spyOn(User, "findById").mockReturnValue(
      chain({ email: "a@b.co", plusUntil: null }) as never,
    );
    vi.spyOn(Subscription, "findOne").mockReturnValue(chain(null) as never);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => "secret" }),
    );
    const res = await request(app).post("/api/billing/checkout").set(auth);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("secret");
  });
});

describe("test mode safeguards (live-only server)", () => {
  afterEach(() => {
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = true;
  });

  const withTestMode = (testMode: boolean) => {
    const payload = subscriptionEvent("subscription_created");
    return { ...payload, meta: { ...payload.meta, test_mode: testMode } };
  };

  it("ignores test-mode webhooks, so a fake card never grants Plus", async () => {
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = false;
    const { upsert, user } = spies();
    const res = await send(withTestMode(true));
    expect(res.status).toBe(200);
    expect(res.body.ignored).toBe("test_mode");
    expect(upsert).not.toHaveBeenCalled();
    expect(user).not.toHaveBeenCalled();
  });

  it("still applies real (live-mode) webhooks", async () => {
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = false;
    const { upsert } = spies();
    expect((await send(withTestMode(false))).status).toBe(200);
    expect(upsert).toHaveBeenCalled();
  });

  it("accepts test-mode webhooks when test mode is switched on", async () => {
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = true;
    const { upsert } = spies();
    await send(withTestMode(true));
    expect(upsert).toHaveBeenCalledWith(
      expect.anything(),
      { $set: expect.objectContaining({ testMode: true }) },
      { upsert: true },
    );
  });

  it("does not send buyers to a test-mode checkout", async () => {
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = false;
    vi.spyOn(User, "findById").mockReturnValue(
      chain({ email: "a@b.co", plusUntil: null }) as never,
    );
    vi.spyOn(Subscription, "findOne").mockReturnValue(chain(null) as never);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({
          data: { attributes: { url: "https://shop.example/test", test_mode: true } },
        }),
      }),
    );
    const res = await request(app).post("/api/billing/checkout").set(auth);
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain("shop.example");
  });
});

describe("finding the account behind a subscription", () => {
  it("falls back to the buyer's email when the checkout carried no user id", async () => {
    const { upsert, user } = spies();
    const findByEmail = vi
      .spyOn(User, "findOne")
      .mockReturnValue(chain({ _id: new mongoose.Types.ObjectId(USER) }) as never);
    const res = await send(
      subscriptionEvent("subscription_created", { user_email: "Sam@Example.com" }, null),
    );
    expect(res.status).toBe(200);
    expect(findByEmail).toHaveBeenCalledWith({ email: "sam@example.com" });
    expect(upsert).toHaveBeenCalledWith(
      upsertFilter,
      { $set: expect.objectContaining({ user: USER_ID }) },
      { upsert: true },
    );
    expect(user).toHaveBeenCalledWith({ _id: USER_ID }, expect.anything());
  });

  it("keeps using the account already linked to the subscription", async () => {
    const { upsert } = spies({
      user: new mongoose.Types.ObjectId(USER),
      providerUpdatedAt: new Date("2020-01-01T00:00:00Z"),
    });
    await send(subscriptionEvent("subscription_updated", {}, null));
    expect(upsert).toHaveBeenCalledWith(
      upsertFilter,
      { $set: expect.objectContaining({ user: USER_ID }) },
      { upsert: true },
    );
  });
});
