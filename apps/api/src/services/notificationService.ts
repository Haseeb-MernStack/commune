import type { Types } from "mongoose";
import type { NotificationType } from "@commune/shared";
import { logger } from "../config/logger.js";
import { Notification } from "../models/Notification.js";
import { pushConfigured, pushToUser } from "./pushService.js";
import { emitToUsers } from "./realtime.js";
import { invalidateUnread } from "./unreadCounts.js";
import { runInBackground } from "../utils/background.js";

interface NotifyInput {
  /** Recipient. */
  user: Types.ObjectId | string;
  /** The user who did the thing (id as string). */
  actor: string;
  /** Their username, for the push text (`req.account` has it). */
  actorName: string;
  /** The recipient muted the actor (`assertNotBlockedBy` says so): nothing is created. */
  muted: boolean;
  type: NotificationType;
  post?: Types.ObjectId | string;
}

/**
 * Creates a notification. Never throws: a failed notification must not break the
 * action (like, comment, follow) that triggered it.
 *
 * Likes and follows are upserted so repeated like/unlike or follow/unfollow does not
 * spam the recipient; each comment creates its own notification.
 *
 * The caller has already refused people the recipient blocked and knows the actor's name, so
 * neither is looked up here. A mute or block saved after the caller's check, while the like,
 * comment or follow is being written, applies from the next one on.
 */
export async function notify(input: NotifyInput): Promise<void> {
  const { user, actor, actorName, muted, type, post } = input;
  if (muted || user.toString() === actor) return;
  try {
    const key = { user, actor, type, post: post ?? null };
    if (type === "comment") {
      await Notification.create({ ...key, read: false });
    } else {
      await Notification.updateOne(
        key,
        { $set: { read: false, createdAt: new Date() } },
        { upsert: true },
      );
    }
    await invalidateUnread("notifications", user);
    // A hint only (no content): the client refetches its notifications.
    runInBackground(() => emitToUsers([user], "notification:new"), "realtime notification:new");
    if (pushConfigured()) {
      runInBackground(async () => {
        const text = {
          like: "liked your post",
          comment: "commented on your post",
          follow: "started following you",
        }[type];
        await pushToUser(user.toString(), "social", {
          title: "Commune",
          body: `@${actorName} ${text}`,
          url: post ? `/posts/${post.toString()}` : `/u/${actorName}`,
          tag: `social-${type}-${post?.toString() ?? actor}`,
        });
      }, "notification push");
    }
  } catch (err) {
    logger.warn({ err }, "Failed to create notification");
  }
}
