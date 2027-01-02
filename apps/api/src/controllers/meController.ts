import type { Request, Response } from "express";
import type { ChangePasswordInput } from "@commune/shared";
import * as authService from "../services/authService.js";
import { clientContext } from "../utils/clientInfo.js";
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

/** POST /me/password: changes the password and answers with a fresh session for this device. */
export async function changePassword(req: Request, res: Response) {
  const input = req.body as ChangePasswordInput;
  res.json(await authService.changePassword(req.userId!, input, res, clientContext(req)));
}
