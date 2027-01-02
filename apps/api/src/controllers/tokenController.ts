import type { Request, Response } from "express";
import type { CreateApiTokenInput } from "@commune/shared";
import { clientContext } from "../utils/clientInfo.js";
import { createToken, listTokens, revokeToken } from "../services/apiTokens.js";

/** GET /users/me/tokens: the owner's working tokens. Never includes a secret. */
export async function list(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  res.json({ items: await listTokens(req.userId!) });
}

/** POST /users/me/tokens: the answer holds the secret, once. Must never be cached or logged. */
export async function create(req: Request, res: Response) {
  const body = req.body as CreateApiTokenInput;
  const created = await createToken(req.userId!, body, clientContext(req));
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json(created);
}

/** DELETE /users/me/tokens/:id */
export async function revoke(req: Request, res: Response) {
  await revokeToken(req.userId!, String(req.params.id), clientContext(req));
  res.status(204).end();
}
