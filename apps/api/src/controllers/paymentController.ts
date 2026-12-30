import express from "express";
import mongoose from "mongoose";
import type { Request, Response } from "express";
import type { CheckoutResponse } from "@commune/shared";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { User } from "../models/User.js";
import {
  PaymentsNotLiveError,
  createCheckoutUrl,
  parseWebhook,
  paymentsMode,
  verifyWebhookSignature,
} from "../services/paymentService.js";
import { applySubscriptionEvent } from "../services/billingService.js";
import {
  claimEvent,
  finishEvent,
  isOrderRefunded,
  isTooOld,
  type PaymentEvent,
} from "../services/webhookEventService.js";
import { earningsFor, recordPurchase } from "../services/purchaseService.js";
import { AppError, badRequest, conflict, notFound } from "../utils/errors.js";

/** Starts a purchase of one post. Returns the URL the browser should go to next. */
export async function checkout(req: Request, res: Response) {
  const id = req.params.id;
  if (!id || !mongoose.isValidObjectId(id)) throw badRequest("Invalid id");

  const post = await Post.findById(id).select("author priceCents").lean();
  if (!post) throw notFound("Post not found");
  if (post.priceCents == null) throw badRequest("This post is free");
  if (post.author.toString() === req.userId) throw badRequest("You can't buy your own post");
  if (await Purchase.exists({ user: req.userId, post: id })) {
    throw conflict("You have already unlocked this post");
  }

  if (paymentsMode === null) throw new AppError(503, "Payments are not set up yet");

  if (paymentsMode === "mock") {
    // Local testing only: pay nothing, unlock immediately.
    await recordPurchase({
      userId: req.userId!,
      postId: id,
      creatorId: post.author.toString(),
      amountCents: post.priceCents,
      currency: "USD",
      provider: "mock",
      orderId: `mock_${id}_${req.userId}`,
    });
    const body: CheckoutResponse = { url: `${env.CLIENT_ORIGIN}/posts/${id}?unlocked=1` };
    res.json(body);
    return;
  }

  const buyer = await User.findById(req.userId).select("email").lean();
  try {
    const url = await createCheckoutUrl({
      postId: id,
      userId: req.userId!,
      email: buyer?.email ?? "",
      priceCents: post.priceCents,
    });
    const body: CheckoutResponse = { url };
    res.json(body);
  } catch (err) {
    if (err instanceof PaymentsNotLiveError) {
      logger.error("Checkout refused: Lemon Squeezy is in test mode but test mode is not accepted");
      throw new AppError(503, "Payments are not open yet, please try again soon");
    }
    logger.error({ err }, "Could not create checkout");
    throw new AppError(502, "Payments are unavailable right now, try again later");
  }
}

export async function earnings(req: Request, res: Response) {
  res.json(await earningsFor(req.userId!));
}

/** Body parser for the webhook: the signature is over the exact bytes, so keep them raw. */
export const rawBody = express.raw({ type: "*/*", limit: "200kb" });

/** Revokes the access an order gave and takes the sale out of the creator's earnings. */
async function removePurchase(orderId: string) {
  await Purchase.deleteOne({ provider: "lemonsqueezy", providerOrderId: String(orderId) });
}

/**
 * Applies one event. It can run twice for the same event (when a delivery failed halfway), so
 * every branch must be safe to repeat. Returns false when a subscription belongs to no known
 * account: nothing was applied, and the same event must stay possible to send again.
 */
async function applyPaymentEvent(event: PaymentEvent): Promise<boolean> {
  if (event.kind === "refunded" && event.full) {
    // Revoke access and take the sale out of the creator's earnings.
    await removePurchase(event.orderId);
  } else if (event.kind === "refunded") {
    // A partial refund (a goodwill credit, say) keeps the buyer's access and the sale. The
    // creator's share is not changed automatically: log it so it can be settled by hand.
    logger.warn(
      { orderId: event.orderId, refundedCents: event.refundedCents, totalCents: event.totalCents },
      "Partial refund on a post purchase: access kept, review the creator's earnings by hand",
    );
  } else if (event.kind === "subscription") {
    return applySubscriptionEvent(event);
  } else if (event.kind === "paid") {
    const valid = mongoose.isValidObjectId(event.postId) && mongoose.isValidObjectId(event.userId);
    const post = valid
      ? await Post.findById(new mongoose.Types.ObjectId(event.postId))
          .select("author priceCents")
          .lean()
      : null;
    if (await isOrderRefunded(event.orderId)) {
      logger.info({ orderId: event.orderId }, "Ignored a payment for an order already refunded");
    } else if (!post || post.priceCents == null) {
      // Paid for a post that no longer exists. Log loudly: this needs a manual refund.
      logger.error({ event }, "Payment received for a missing or free post");
    } else {
      const recorded = await recordPurchase({
        userId: event.userId,
        postId: event.postId,
        creatorId: post.author.toString(),
        amountCents: event.amountCents,
        currency: event.currency,
        provider: "lemonsqueezy",
        orderId: event.orderId,
      });
      if (await isOrderRefunded(event.orderId)) {
        // The refund arrived while the purchase was being recorded, and may have found nothing to
        // remove. It is written to the ledger before it is applied, so one of the two sees the other.
        await removePurchase(event.orderId);
      } else if (!recorded) {
        // Not recorded: either this order was delivered again (a retry, stay silent), or a
        // second order for a post the buyer already owns, which the buyer paid for and must be refunded.
        const retry = await Purchase.exists({
          provider: "lemonsqueezy",
          providerOrderId: String(event.orderId),
        });
        if (!retry) {
          logger.error(
            { orderId: event.orderId, userId: event.userId, postId: event.postId },
            "Duplicate payment for a post the buyer already owns: needs a manual refund",
          );
        }
      }
    }
  }
  return true;
}

/**
 * Lemon Squeezy calls this after a payment. Mounted in app.ts BEFORE the JSON parser.
 * Always answers 200 for events we choose to ignore, so the provider doesn't keep retrying.
 */
export async function lemonSqueezyWebhook(req: Request, res: Response) {
  if (paymentsMode !== "lemonsqueezy") {
    res.status(503).json({ error: "Payments are not configured", code: "SERVICE_UNAVAILABLE" });
    return;
  }
  const body = req.body as Buffer;
  const signature = req.get("X-Signature");
  if (!Buffer.isBuffer(body) || !verifyWebhookSignature(body, signature)) {
    res.status(401).json({ error: "Invalid signature", code: "UNAUTHORIZED" });
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    res.status(400).json({ error: "Invalid JSON", code: "INVALID_JSON" });
    return;
  }

  const event = parseWebhook(payload);
  // Test-mode events (fake card) must never grant anything on a live site. Answer 200 so
  // Lemon Squeezy does not keep retrying, and note it in the log.
  if (event.kind !== "ignored" && event.testMode && !env.LEMONSQUEEZY_ACCEPT_TEST_MODE) {
    logger.warn(
      { kind: event.kind },
      "Ignored a test-mode webhook (LEMONSQUEEZY_ACCEPT_TEST_MODE is off)",
    );
    res.json({ received: true, ignored: "test_mode" });
    return;
  }
  if (event.kind === "ignored") {
    res.json({ received: true });
    return;
  }
  if (isTooOld(event)) {
    logger.warn({ kind: event.kind }, "Refused a payment webhook that is too old");
    res.status(400).json({ error: "Event is too old", code: "EVENT_TOO_OLD" });
    return;
  }

  const claim = await claimEvent(body, event);
  if (claim.state === "duplicate") {
    logger.info({ kind: event.kind }, "Ignored a payment webhook that was already applied");
    res.json({ received: true, ignored: "duplicate" });
    return;
  }
  if (claim.state === "busy") {
    // Not a 200: if the other delivery fails, the provider must still try again.
    throw conflict("This event is being processed");
  }
  let applied: boolean;
  try {
    applied = await applyPaymentEvent(event);
    await finishEvent(claim, applied ? "processed" : "failed");
  } catch (err) {
    // Let the provider's next retry take the event again. If this write fails too, the claim times out.
    await finishEvent(claim, "failed").catch((markErr: unknown) =>
      logger.error({ err: markErr }, "Could not mark a payment webhook as failed"),
    );
    throw err;
  }
  if (!applied) {
    // Trying again right away would not help, so answer 200. The event can be resent by hand.
    res.json({ received: true, ignored: "unknown_account" });
    return;
  }
  logger.info({ kind: event.kind }, "Applied a payment webhook");
  res.json({ received: true });
}
