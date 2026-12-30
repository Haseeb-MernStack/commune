import mongoose from "mongoose";
import { env, isProd } from "../config/env.js";
import { Subscription } from "../models/Subscription.js";
import { User } from "../models/User.js";
import { invalidateAccount } from "./accountCache.js";
import type { BillingDTO } from "@commune/shared";
import { logger } from "../config/logger.js";
import { isPlusActive, plusUntilFor } from "../utils/plan.js";
import type { WebhookEvent } from "./paymentService.js";
import { paymentsMode, plusAvailable } from "./paymentService.js";

type SubscriptionEvent = Extract<WebhookEvent, { kind: "subscription" }>;

/**
 * Applies one Lemon Squeezy subscription snapshot: stores it and recomputes the user's
 * plusUntil. Safe to call repeatedly and out of order. Returns false when the event belongs to no
 * known account, so nothing was stored and it can be sent again.
 */
export async function applySubscriptionEvent(event: SubscriptionEvent): Promise<boolean> {
  const existing = await Subscription.findOne({ providerSubscriptionId: event.subscriptionId })
    .select("user providerUpdatedAt")
    .lean();
  if (
    existing?.providerUpdatedAt &&
    existing.providerUpdatedAt.getTime() > event.updatedAt.getTime()
  )
    return true; // stale

  // Whose subscription is this? Our checkout tags it with the user id. If that is missing (a
  // subscription made outside our checkout), fall back to the account we already linked to it,
  // then to the buyer's email address (the webhook is signed, so the email can be trusted).
  let rawUserId = event.userId ?? existing?.user?.toString() ?? null;
  // The id comes from the webhook body: only ever use it as a real ObjectId, never as a query
  // object or operator.
  if (rawUserId && !mongoose.isValidObjectId(rawUserId)) rawUserId = null;
  let userId = rawUserId;
  if (!userId && event.email) {
    const byEmail = await User.findOne({ email: event.email.toLowerCase() }).select("_id").lean();
    userId = byEmail?._id.toString() ?? null;
  }
  if (!userId || !mongoose.isValidObjectId(userId)) {
    logger.error(
      { subscriptionId: event.subscriptionId },
      "Subscription event for an unknown user",
    );
    return false;
  }

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const snapshot = {
    status: event.status,
    cancelled: event.cancelled,
    renewsAt: event.renewsAt,
    endsAt: event.endsAt,
  };
  const store = () =>
    Subscription.findOneAndUpdate(
      replaceFilter(event, userObjectId),
      {
        $set: {
          user: userObjectId,
          providerSubscriptionId: event.subscriptionId,
          provider: "lemonsqueezy",
          providerCustomerId: event.customerId,
          providerUpdatedAt: event.updatedAt,
          testMode: event.testMode,
          ...snapshot,
        },
      },
      { upsert: true },
    );
  try {
    // A duplicate key means no row matched the filter, so the upsert tried to insert a second one
    // (the unique indexes on `user` and `providerSubscriptionId` refused it). Either the stored row
    // is newer, or another event inserted the first row at the same moment and may be older. Now
    // that the row exists, a second try lets the filter decide.
    await store().catch((err: unknown) => {
      if (!isDuplicateKey(err)) throw err;
      return store();
    });
  } catch (err) {
    if (isDuplicateKey(err)) {
      logger.info({ subscriptionId: event.subscriptionId }, "Ignored a stale subscription event");
      return true;
    }
    throw err;
  }
  await User.updateOne({ _id: userObjectId }, { $set: { plusUntil: plusUntilFor(snapshot) } });

  // Another snapshot may have been stored and applied between the two writes above. Then the line
  // above put the older date back, so apply the stored snapshot until nothing has changed. Compare
  // the subscription as well as the time: a new subscription may replace an ended one whose
  // snapshot is dated later.
  let applied = { id: event.subscriptionId, at: event.updatedAt.getTime() };
  for (;;) {
    const latest = await Subscription.findOne({ user: userObjectId })
      .select("providerSubscriptionId status cancelled renewsAt endsAt providerUpdatedAt")
      .lean();
    if (!latest?.providerUpdatedAt) break;
    const stored = { id: latest.providerSubscriptionId, at: latest.providerUpdatedAt.getTime() };
    if (stored.id === applied.id && stored.at === applied.at) break;
    const plusUntil = plusUntilFor({
      status: latest.status,
      cancelled: latest.cancelled,
      renewsAt: latest.renewsAt ?? null,
      endsAt: latest.endsAt ?? null,
    });
    await User.updateOne({ _id: userObjectId }, { $set: { plusUntil } });
    applied = stored;
  }
  invalidateAccount(userObjectId);
  return true;
}

const isDuplicateKey = (err: unknown) => (err as { code?: number }).code === 11000;

const ENDED_STATUSES = ["cancelled", "expired"];

/**
 * Which stored row this snapshot may overwrite. The database evaluates it in the same write, so a
 * concurrent delivery cannot slip in between a check and the update.
 *  - The same provider subscription, unless the stored snapshot is newer.
 *  - The user's row, when its subscription has already ended (cancelled or expired). A member who
 *    cancels and subscribes again gets a new provider subscription id, and must be recorded then,
 *    whatever the dates say.
 *  - The user's row, when the snapshot is live and not older than the stored one. An ended
 *    snapshot from an earlier subscription never replaces a live row.
 */
function replaceFilter(
  event: SubscriptionEvent,
  userId: mongoose.Types.ObjectId,
): Record<string, unknown> {
  // Missing on legacy rows, which then count as older.
  const notNewer = { $not: { $gt: event.updatedAt } };
  const ended = { $or: [{ cancelled: true }, { status: { $in: ENDED_STATUSES } }] };
  const live = !event.cancelled && !ENDED_STATUSES.includes(event.status);
  const options: Record<string, unknown>[] = [
    { providerSubscriptionId: event.subscriptionId, providerUpdatedAt: notNewer },
    { user: userId, providerSubscriptionId: { $ne: event.subscriptionId }, ...ended },
  ];
  if (live) options.push({ user: userId, providerUpdatedAt: notNewer });
  return { $or: options };
}

/** Local-development stand-in for a purchase: 30 days of Plus, no payment. Never in production. */
export async function activateMockPlus(userId: string): Promise<void> {
  if (isProd) throw new Error("Mock billing is disabled in production");
  const renewsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const snapshot = { status: "active", cancelled: false, renewsAt, endsAt: null };
  await Subscription.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        provider: "mock",
        providerSubscriptionId: `mock_${userId}`,
        providerUpdatedAt: new Date(),
        ...snapshot,
      },
    },
    { upsert: true },
  );
  await User.updateOne({ _id: userId }, { $set: { plusUntil: plusUntilFor(snapshot) } });
  invalidateAccount(userId);
}

/** Local-development stand-in for cancelling in the customer portal: access ends right away. */
export async function cancelMockPlus(userId: string): Promise<void> {
  if (isProd) throw new Error("Mock billing is disabled in production");
  await Subscription.updateOne(
    { user: userId },
    {
      $set: {
        status: "cancelled",
        cancelled: true,
        endsAt: new Date(),
        providerUpdatedAt: new Date(),
      },
    },
  );
  await User.updateOne({ _id: userId }, { $set: { plusUntil: new Date() } });
  invalidateAccount(userId);
}

export async function billingFor(userId: string): Promise<BillingDTO> {
  const [user, sub] = await Promise.all([
    User.findById(userId).select("plusUntil").lean(),
    Subscription.findOne({ user: userId }).select("status cancelled renewsAt endsAt").lean(),
  ]);
  return {
    plus: isPlusActive(user?.plusUntil),
    plusUntil: user?.plusUntil ? user.plusUntil.toISOString() : null,
    cancelled: Boolean(sub?.cancelled),
    status: sub?.status ?? null,
    renewsAt: sub?.renewsAt ? new Date(sub.renewsAt).toISOString() : null,
    endsAt: sub?.endsAt ? new Date(sub.endsAt).toISOString() : null,
    // A renewal payment failed: access continues briefly while the provider retries the card.
    pastDue: sub?.status === "past_due",
    testMode: paymentsMode === "lemonsqueezy" && env.LEMONSQUEEZY_ACCEPT_TEST_MODE,
    priceLabel: env.PLUS_PRICE_LABEL,
    available: plusAvailable && paymentsMode !== null,
  };
}
