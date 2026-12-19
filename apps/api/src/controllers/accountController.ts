import type { Request, Response } from "express";
import * as authService from "../services/authService.js";
import * as accountService from "../services/accountService.js";
import { User } from "../models/User.js";
import { clientContext } from "../utils/clientInfo.js";
import { forbidden, notFound } from "../utils/errors.js";

export async function forgotPassword(req: Request, res: Response) {
  await accountService.requestPasswordReset((req.body as { email: string }).email, req.ip);
  // Same answer for every address so the endpoint can't be used to find registered emails.
  res.status(202).json({ message: "If that email has an account, a reset link is on its way." });
}

export async function resetPassword(req: Request, res: Response) {
  const { token, password } = req.body as { token: string; password: string };
  await accountService.resetPassword(token, password, clientContext(req));
  res.status(204).end();
}

export async function verifyEmail(req: Request, res: Response) {
  const { token } = req.body as { token: string };
  // The link of a new sign-up creates the account and signs the person in (200). The link of an
  // existing account that still had to confirm its address just confirms it (204).
  const session = await authService.confirmSignup(token, res, clientContext(req));
  if (session) return void res.json(session);
  await accountService.verifyEmail(token, clientContext(req));
  res.status(204).end();
}

export async function resendVerification(req: Request, res: Response) {
  const user = await User.findById(req.userId).select("email username emailVerified banned").lean();
  if (!user) throw notFound("User not found");
  if (user.banned) throw forbidden("This account has been suspended");
  if (!user.emailVerified) await accountService.sendVerificationEmail(user, req.ip);
  res.status(204).end();
}
