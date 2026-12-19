import type { Request, Response } from "express";
import type { DeleteAccountInput } from "@commune/shared";
import { clearRefreshCookie } from "../services/authService.js";
import { listSecurityEvents } from "../services/securityEvents.js";
import { buildDataExport, deleteAccount } from "../services/accountDataService.js";

/** Everything the site holds about the signed-in person, as a JSON file they can keep. */
export async function exportMyData(req: Request, res: Response) {
  const data = await buildDataExport(req.userId!);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Disposition", 'attachment; filename="commune-data.json"');
  res.json(data);
}

/** Erases the signed-in person's account and signs this browser out. */
export async function deleteMyAccount(req: Request, res: Response) {
  await deleteAccount(req.userId!, req.body as DeleteAccountInput);
  clearRefreshCookie(res);
  res.status(204).end();
}

/**
 * The signed-in person's security activity (sign-ins, password resets and so on), newest first.
 * Only their own events can be read: the owner comes from the session, never from the request.
 *
 * @route GET /api/users/me/security-events
 * @auth required
 */
export async function listMySecurityEvents(req: Request, res: Response) {
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
  res.setHeader("Cache-Control", "no-store");
  res.json(await listSecurityEvents(req.userId!, cursor));
}
