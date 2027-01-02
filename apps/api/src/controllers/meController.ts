import type { Request, Response } from "express";
import { countUnreadMessages } from "./messageController.js";
import { countUnreadNotifications } from "./notificationController.js";

/** GET /me/counts: both header badge counts in one request. */
export async function counts(req: Request, res: Response) {
  const me = req.userId!;
  const [notifications, messages] = await Promise.all([
    countUnreadNotifications(me, req),
    countUnreadMessages(me),
  ]);
  res.json({ notifications, messages });
}
