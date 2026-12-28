import type { Request, Response } from "express";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { toNotificationDTO, type PopulatedNotification } from "../utils/serializers.js";
import { hiddenAuthorIds } from "../services/blockService.js";
import { cachedUnread, invalidateUnread } from "../services/unreadCounts.js";

export async function list(req: Request, res: Response) {
  const hidden = await hiddenAuthorIds(req.userId!, req);
  const rows = (await Notification.find({ user: req.userId, actor: { $nin: hidden } })
    .sort({ createdAt: -1 })
    .limit(30)
    .populate("actor", "username")
    .lean()) as unknown as PopulatedNotification[];
  const postIds = [
    ...new Set(
      rows
        .map((r) => r.post)
        .filter(Boolean)
        .map(String),
    ),
  ];
  if (postIds.length === 0) {
    res.json(rows.map(toNotificationDTO));
    return;
  }
  // Drop notifications pointing at a removed post while background cleanup finishes (or after
  // a partial run) so no notification ever links to a missing post.
  const existing = await Post.find({ _id: { $in: postIds } })
    .select("_id")
    .lean();
  const kept = new Set(existing.map((p) => String(p._id)));
  res.json(rows.filter((r) => !r.post || kept.has(String(r.post))).map(toNotificationDTO));
}

/** The unread notification count for the badge, shared with GET /me/counts. */
export async function countUnreadNotifications(me: string, req?: Request) {
  return cachedUnread("notifications", me, async () => {
    const hidden = await hiddenAuthorIds(me, req);
    return Notification.countDocuments({ user: me, read: false, actor: { $nin: hidden } });
  });
}

export async function unreadCount(req: Request, res: Response) {
  const count = await countUnreadNotifications(req.userId!, req);
  res.json({ count });
}

export async function markAllRead(req: Request, res: Response) {
  await Notification.updateMany({ user: req.userId, read: false }, { $set: { read: true } });
  await invalidateUnread("notifications", req.userId!);
  res.status(204).end();
}
