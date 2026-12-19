import type { Request, Response } from "express";
import * as authService from "../services/authService.js";
import { clientContext } from "../utils/clientInfo.js";
import { REFRESH_COOKIE } from "../services/authService.js";

/**
 * Registers a new user account and sends a verification email. With `REQUIRE_VERIFIED_EMAIL`
 * off it also starts a session (201). With it on, no account exists until the emailed link is
 * opened, and the answer is 202 `{ verificationRequired: true, email }` with no session.
 *
 * @route POST /api/auth/register
 * @auth public
 * @throws 400 when the body fails `registerSchema` or uses a disposable email domain
 * @throws 409 "Email or username is already taken"
 * @throws 502 when the confirmation email could not be sent (confirmation required)
 * @throws 429 when the auth rate limit is reached (20 attempts per 15 minutes)
 */
export async function register(req: Request, res: Response) {
  const result = await authService.register(req.body, res, req.ip, clientContext(req));
  // 202: accepted, but nobody is signed in until the emailed link is opened.
  res.status("verificationRequired" in result ? 202 : 201).json(result);
}

/**
 * Asks for a new confirmation link. Always answers 204, so it cannot be used to find out which
 * emails have accounts or pending sign-ups.
 *
 * @route POST /api/auth/request-verification
 * @auth public
 * @throws 400 when the body fails `requestVerificationSchema`
 * @throws 429 when the email rate limit is reached (5 per 15 minutes) or the site's email allowance is used up
 */
export async function requestVerification(req: Request, res: Response) {
  await authService.requestVerification((req.body as { email: string }).email, req.ip);
  res.status(204).end();
}

/**
 * Signs in with email and password, issuing an access token and refresh cookie.
 *
 * @route POST /api/auth/login
 * @auth public
 * @throws 400 when the body fails `loginSchema`
 * @throws 401 "Invalid email or password" when credentials are invalid or the account is locked
 * @throws 403 "This account has been suspended"
 * @throws 403 EMAIL_NOT_VERIFIED when confirmation is required and the address has not been confirmed
 * @throws 429 when the auth rate limit is reached (20 attempts per 15 minutes)
 */
export async function login(req: Request, res: Response) {
  res.json(await authService.login(req.body, res, clientContext(req)));
}

/**
 * Rotates the refresh cookie and issues a fresh access token.
 *
 * @route POST /api/auth/refresh
 * @auth public (requires the `commune_rt` refresh cookie)
 * @throws 401 "No session" when the refresh cookie is missing
 * @throws 401 "Session expired" when the token is invalid, expired, or the account is missing or suspended
 * @throws 429 when the refresh rate limit is reached (300 requests per 15 minutes)
 */
export async function refresh(req: Request, res: Response) {
  const presented = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
  res.json(await authService.refresh(presented, res));
}

/**
 * Ends the current session by deleting the refresh token and clearing its cookie.
 *
 * @route POST /api/auth/logout
 * @auth public (reads the `commune_rt` refresh cookie if present)
 */
export async function logout(req: Request, res: Response) {
  const presented = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
  await authService.logout(presented, res);
  res.status(204).end();
}

/**
 * Signs in or creates an account using a Google ID token.
 *
 * @route POST /api/auth/google
 * @auth public
 * @throws 400 when the body fails `googleLoginSchema`
 * @throws 401 "Google sign-in failed" when the ID token is invalid or expired
 * @throws 403 "This account has been suspended"
 * @throws 429 when the auth rate limit is reached (20 attempts per 15 minutes)
 * @throws 502 "Google sign-in is unavailable right now" when Google's public keys cannot be fetched
 * @throws 503 "Google sign-in is not set up" when `GOOGLE_CLIENT_ID` is not configured
 */
export async function google(req: Request, res: Response) {
  res.json(await authService.loginWithGoogle(req.body.credential, res, clientContext(req)));
}
