import crypto from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { Subscription } from "../models/Subscription.js";
import { User } from "../models/User.js";
import { WEBHOOK_EVENT_RETENTION_DAYS, WebhookEvent } from "../models/WebhookEvent.js";
import { CLAIM_TIMEOUT_MS, WEBHOOK_MAX_AGE_MS } from "../services/webhookEventService.js";
import { RENEWAL_GRACE_MS } from "../utils/plan.js";

const app = createApp();
const BUYER = new mongoose.Types.ObjectId().toString();
const CREATOR = new mongoose.Types.ObjectId().toString();
const POST_ID = new mongoose.Types.ObjectId().toString();
const DAY_MS = 24 * 60 * 60 * 1000;

const chain = (value: unknown) => ({ select: () => ({ lean: () => Promise.resolve(value) }) });
const duplicateKey = () => Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function send(payload: unknown, signature?: string) {
  const raw = JSON.stringify(payload);
  const valid = crypto.createHmac("sha256", "whsec_test").update(raw).digest("hex");
  return request(app)
    .post("/api/webhooks/lemonsqueezy")
    .set("Content-Type", "application/json")
    .set("X-Signature", signature ?? valid)
    .send(raw);
}

const order = (event = "order_created", attributes: Record<string, unknown> = {}) => ({
  meta: { event_name: event, custom_data: { post_id: POST_ID, user_id: BUYER } },
  data: {
    id: "9001",
    type: "orders",
    attributes: { status: "paid", subtotal: 1000, updated_at: ago(60_000), ...attributes },
  },
});
const refund = () => order("order_refunded", { status: "refunded", refunded: true });

const subscription = (attributes: Record<string, unknown>) => ({
  meta: { event_name: "subscription_updated", custom_data: { user_id: BUYER } },
  data: {
    id: "sub_77",
    type: "subscriptions",
    attributes: { status: "active", cancelled: false, ends_at: null, ...attributes },
  },
});

interface EventRow {
  eventHash: string;
  status: string;
  claimedAt: Date;
  subjectId: string;
  fullRefund: boolean;
}

/** An in-memory webhookevents collection with its unique index on `eventHash`. */
function fakeLedger() {
  const rows: EventRow[] = [];
  vi.spyOn(WebhookEvent, "findOneAndUpdate").mockImplementation(((
    filter: { eventHash: string; $or: [unknown, { claimedAt: { $lt: Date } }] },
    update: { $set: Partial<EventRow>; $setOnInsert: Partial<EventRow> },
  ) => {
    const row = rows.find((r) => r.eventHash === filter.eventHash);
    if (!row) {
      rows.push({
        eventHash: filter.eventHash,
        ...update.$setOnInsert,
        ...update.$set,
      } as EventRow);
      return Promise.resolve(null);
    }
    const expired = row.status === "processing" && row.claimedAt < filter.$or[1].claimedAt.$lt;
    if (row.status !== "failed" && !expired) return Promise.reject(duplicateKey());
    Object.assign(row, update.$set);
    return Promise.resolve(row);
  }) as never);
  vi.spyOn(WebhookEvent, "updateOne").mockImplementation(((
    filter: { eventHash: string; claimedAt: Date },
    update: { $set: Partial<EventRow> },
  ) => {
    const row = rows.find(
      (r) =>
        r.eventHash === filter.eventHash && r.claimedAt.getTime() === filter.claimedAt.getTime(),
    );
    if (row) Object.assign(row, update.$set);
    return Promise.resolve({});
  }) as never);
  vi.spyOn(WebhookEvent, "exists").mockImplementation(((filter: Partial<EventRow>) =>
    Promise.resolve(
      rows.some((r) => Object.entries(filter).every(([k, v]) => r[k as keyof EventRow] === v))
        ? { _id: "x" }
        : null,
    )) as never);
  return rows;
}

/** An in-memory purchases collection, keyed by order id. */
function fakePurchases() {
  const orders = new Set<string>();
  const create = vi.spyOn(Purchase, "create").mockImplementation(((doc: {
    providerOrderId: string;
  }) => {
    if (orders.has(doc.providerOrderId)) return Promise.reject(duplicateKey());
    orders.add(doc.providerOrderId);
    return Promise.resolve({});
  }) as never);
  const remove = vi.spyOn(Purchase, "deleteOne").mockImplementation(((filter: {
    providerOrderId: string;
  }) => {
    orders.delete(filter.providerOrderId);
    return Promise.resolve({});
  }) as never);
  vi.spyOn(Purchase, "exists").mockImplementation(((filter: { providerOrderId: string }) =>
    Promise.resolve(orders.has(filter.providerOrderId) ? { _id: "x" } : null)) as never);
  return { orders, create, remove };
}

type Condition = Record<string, unknown>;

/** Evaluates the few query operators that the subscription upsert uses. */
function matches(row: Condition, filter: Condition): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$or") return (expected as Condition[]).some((option) => matches(row, option));
    const actual = row[key];
    if (expected instanceof mongoose.Types.ObjectId) return expected.equals(actual as string);
    if (expected === null || typeof expected !== "object") return actual === expected;
    const operators = expected as { $ne?: unknown; $in?: unknown[]; $not?: { $gt: Date } };
    if ("$ne" in operators) return actual !== operators.$ne;
    if (operators.$in) return operators.$in.includes(actual);
    if (operators.$not) return !((actual as Date) > operators.$not.$gt);
    throw new Error(`Unexpected condition on ${key}`);
  });
}

/** An in-memory subscriptions collection holding one user's row, with its unique index on `user`. */
function fakeSubscription() {
  const stored: { row: Condition | null } = { row: null };
  vi.spyOn(Subscription, "findOne").mockImplementation(((filter: Condition) =>
    chain(stored.row && matches(stored.row, filter) ? { ...stored.row } : null)) as never);
  vi.spyOn(Subscription, "findOneAndUpdate").mockImplementation(((
    filter: Condition,
    update: { $set: Condition },
  ) => {
    if (stored.row && !matches(stored.row, filter)) return Promise.reject(duplicateKey());
    stored.row = { ...stored.row, ...update.$set };
    return Promise.resolve({});
  }) as never);
  return stored;
}

let ledger: EventRow[];
let purchases: ReturnType<typeof fakePurchases>;

beforeEach(() => {
  ledger = fakeLedger();
  purchases = fakePurchases();
  vi.spyOn(Post, "findById").mockReturnValue(chain({ author: CREATOR, priceCents: 1000 }) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("an event delivered twice", () => {
  it("applies a payment once and answers 200 to the repeat", async () => {
    const event = order();
    expect((await send(event)).body).toEqual({ received: true });
    const repeat = await send(event);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual({ received: true, ignored: "duplicate" });
    expect(purchases.create).toHaveBeenCalledTimes(1);
    expect(ledger).toHaveLength(1);
  });

  it("does not give access back when a payment is repeated after its refund", async () => {
    const event = order();
    await send(event);
    await send(refund());
    expect((await send(event)).body.ignored).toBe("duplicate");
    // The same order in a body that differs, so the ledger does not know it.
    const changed = await send(order("order_created", { updated_at: ago(30_000) }));
    expect(changed.body).toEqual({ received: true });
    expect(purchases.orders.size).toBe(0);
  });

  it("answers 409 while another delivery of the same event is still being applied", async () => {
    const event = order();
    let release = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const inProgress = new Promise<void>((resolve) => (started = resolve));
    vi.spyOn(Post, "findById").mockReturnValue({
      select: () => ({
        lean: async () => {
          started();
          await waiting;
          return { author: CREATOR, priceCents: 1000 };
        },
      }),
    } as never);

    const first = send(event).then((res) => res);
    await inProgress;
    expect((await send(event)).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect(purchases.create).toHaveBeenCalledTimes(1);
  });
});

describe("events in the wrong order", () => {
  it("does not record a payment that arrives after the refund of the same order", async () => {
    expect((await send(refund())).status).toBe(200);
    expect((await send(order())).status).toBe(200);
    expect(purchases.create).not.toHaveBeenCalled();
    expect(purchases.orders.size).toBe(0);
  });

  it("removes the purchase when the refund arrives while it is being recorded", async () => {
    purchases.create.mockImplementationOnce((async (doc: { providerOrderId: string }) => {
      // The refund runs completely, and finds nothing to remove, just before the insert.
      expect((await send(refund())).status).toBe(200);
      purchases.orders.add(doc.providerOrderId);
      return {};
    }) as never);
    expect((await send(order())).status).toBe(200);
    expect(purchases.orders.size).toBe(0);
  });

  it("still records a payment after a partial refund", async () => {
    await send(
      order("order_refunded", { status: "partial_refund", total: 1000, refunded_amount: 300 }),
    );
    await send(order());
    expect(purchases.orders.has("9001")).toBe(true);
  });

  it("keeps the newer Plus date when an older subscription event finishes last", async () => {
    const stored = fakeSubscription();
    let plusUntil: Date | undefined;
    const save = (update: { $set: { plusUntil: Date } }) => {
      plusUntil = update.$set.plusUntil;
      return Promise.resolve({});
    };
    const newer = subscription({
      status: "cancelled",
      cancelled: true,
      ends_at: "2030-01-01T00:00:00.000Z",
      updated_at: ago(1000),
    });
    vi.spyOn(User, "updateOne")
      .mockImplementationOnce((async (_filter: unknown, update: never) => {
        // The newer event is stored and applied before the older one writes its date.
        expect((await send(newer)).status).toBe(200);
        return save(update);
      }) as never)
      .mockImplementation(((_filter: unknown, update: never) => save(update)) as never);

    const older = subscription({
      renews_at: "2031-01-01T00:00:00.000Z",
      updated_at: ago(60_000),
    });
    expect((await send(older)).status).toBe(200);
    expect(plusUntil).toEqual(new Date("2030-01-01T00:00:00.000Z"));
    expect(stored.row?.endsAt).toEqual(new Date("2030-01-01T00:00:00.000Z"));
  });

  it("does not let an older event replace the stored subscription", async () => {
    const stored = fakeSubscription();
    vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    await send(subscription({ renews_at: "2031-01-01T00:00:00.000Z", updated_at: ago(1000) }));
    // As if the older event had looked for a stored row just before the newer one was written.
    vi.spyOn(Subscription, "findOne").mockReturnValueOnce(chain(null) as never);
    const older = subscription({
      renews_at: "2030-01-01T00:00:00.000Z",
      updated_at: ago(60_000),
    });
    expect((await send(older)).status).toBe(200);
    expect(stored.row?.renewsAt).toEqual(new Date("2031-01-01T00:00:00.000Z"));
  });

  it("keeps the date of a new subscription that replaced an ended one with a later timestamp", async () => {
    const stored = fakeSubscription();
    const ended = subscription({
      status: "expired",
      ends_at: "2026-01-01T00:00:00.000Z",
      updated_at: ago(1000),
    });
    const replacement = subscription({
      renews_at: "2031-01-01T00:00:00.000Z",
      updated_at: ago(60_000),
    });
    replacement.data.id = "sub_78";
    let plusUntil: Date | null | undefined;
    const save = (update: { $set: { plusUntil: Date | null } }) => {
      plusUntil = update.$set.plusUntil;
      return Promise.resolve({});
    };
    vi.spyOn(User, "updateOne")
      .mockImplementationOnce((async (_filter: unknown, update: never) => {
        // The new subscription is stored and applied before the ended one writes its date.
        expect((await send(replacement)).status).toBe(200);
        return save(update);
      }) as never)
      .mockImplementation(((_filter: unknown, update: never) => save(update)) as never);

    expect((await send(ended)).status).toBe(200);
    expect(stored.row?.providerSubscriptionId).toBe("sub_78");
    const renewsAt = new Date("2031-01-01T00:00:00.000Z").getTime();
    expect(plusUntil).toEqual(new Date(renewsAt + RENEWAL_GRACE_MS));
  });

  it("applies a newer subscription event that lost the race to insert the first row", async () => {
    vi.spyOn(Subscription, "findOne").mockReturnValue(chain(null) as never);
    const upsert = vi
      .spyOn(Subscription, "findOneAndUpdate")
      .mockRejectedValueOnce(duplicateKey())
      .mockResolvedValue({} as never);
    const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const event = subscription({ renews_at: "2031-01-01T00:00:00.000Z", updated_at: ago(1000) });
    expect((await send(event)).status).toBe(200);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(user).toHaveBeenCalled();
  });
});

describe("a failure in the middle", () => {
  it("answers an error, then applies the event when the provider tries again", async () => {
    const event = order();
    purchases.create.mockRejectedValueOnce(new Error("database went away"));
    expect((await send(event)).status).toBe(500);
    expect(ledger[0]?.status).toBe("failed");

    expect((await send(event)).body).toEqual({ received: true });
    expect(purchases.orders.has("9001")).toBe(true);
    expect(ledger[0]?.status).toBe("processed");
  });

  it("lets a retry take over an event whose delivery crashed", async () => {
    const event = order();
    await send(event);
    Object.assign(ledger[0]!, {
      status: "processing",
      claimedAt: new Date(Date.now() - CLAIM_TIMEOUT_MS - 1000),
    });
    expect((await send(event)).body).toEqual({ received: true });
    expect(ledger[0]?.status).toBe("processed");
    expect(purchases.orders.size).toBe(1);
  });
});

describe("a subscription event that matches no account", () => {
  it("can be sent again once the account can be found", async () => {
    fakeSubscription();
    const user = vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
    const findUser = vi.spyOn(User, "findOne").mockReturnValue(chain(null) as never);
    const event = {
      ...subscription({
        user_email: "buyer@example.com",
        renews_at: "2031-01-01T00:00:00.000Z",
        updated_at: ago(1000),
      }),
      meta: { event_name: "subscription_updated" },
    };
    const first = await send(event);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ received: true, ignored: "unknown_account" });
    expect(user).not.toHaveBeenCalled();

    findUser.mockReturnValue(chain({ _id: new mongoose.Types.ObjectId(BUYER) }) as never);
    expect((await send(event)).body).toEqual({ received: true });
    expect(user).toHaveBeenCalled();
    expect((await send(event)).body.ignored).toBe("duplicate");
  });
});

describe("checks before any work", () => {
  it("still answers 200 to an old test-mode event, so that it is not sent again", async () => {
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = false;
    const event = order("order_created", { updated_at: ago(WEBHOOK_MAX_AGE_MS + DAY_MS) });
    const res = await send({ ...event, meta: { ...event.meta, test_mode: true } });
    env.LEMONSQUEEZY_ACCEPT_TEST_MODE = true;
    expect(res.status).toBe(200);
    expect(res.body.ignored).toBe("test_mode");
    expect(ledger).toHaveLength(0);
  });

  it("writes nothing for a wrong signature", async () => {
    expect((await send(order(), "deadbeef")).status).toBe(401);
    expect(ledger).toHaveLength(0);
  });

  it.each([
    ["payment", () => order("order_created", { updated_at: ago(WEBHOOK_MAX_AGE_MS + DAY_MS) })],
    ["refund", () => order("order_refunded", { updated_at: ago(WEBHOOK_MAX_AGE_MS + DAY_MS) })],
    ["subscription", () => subscription({ updated_at: ago(WEBHOOK_MAX_AGE_MS + DAY_MS) })],
  ])("refuses a %s event that is too old", async (_name, event) => {
    const res = await send(event());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("EVENT_TOO_OLD");
    expect(ledger).toHaveLength(0);
    expect(purchases.create).not.toHaveBeenCalled();
    expect(purchases.remove).not.toHaveBeenCalled();
  });

  it("remembers events for longer than it accepts them", () => {
    expect(WEBHOOK_EVENT_RETENTION_DAYS * DAY_MS).toBeGreaterThan(WEBHOOK_MAX_AGE_MS);
  });
});
