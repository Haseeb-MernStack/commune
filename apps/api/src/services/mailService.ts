import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { env, isProd } from "../config/env.js";
import { logger } from "../config/logger.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const PROVIDER_URL = "https://api.resend.com/emails";
/** How long one try may take. */
const TIMEOUT_MS = 5_000;
/** The waits before the second and the third try: 17 s in all, within Vercel's `maxDuration` of 30 s. */
const RETRY_DELAYS_MS = [500, 1_500];

/** Why a try failed, without the provider's message: it can repeat the address or the content. */
interface Failure {
  reason: string;
  temporary: boolean;
}

/** The provider's name for an error (`validation_error`), "" when it sent none, null when the answer broke off. */
async function errorName(res: Response): Promise<string | null> {
  const text = await res.text().catch(() => null);
  if (text === null) return null;
  return /"name"\s*:\s*"([a-z_]{1,60})"/.exec(text)?.[1] ?? "";
}

/** One try. Returns null when the provider took the email. */
async function tryToSend(init: RequestInit): Promise<Failure | null> {
  try {
    const res = await fetch(PROVIDER_URL, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return null;
    const name = await errorName(res);
    return {
      reason: `Email provider returned ${res.status} ${name ?? "(answer broke off)"}`.trimEnd(),
      temporary:
        res.status >= 500 ||
        res.status === 429 ||
        name === null ||
        // An earlier try ran out of time here, and the provider is still working on it.
        name === "concurrent_idempotent_requests",
    };
  } catch (err) {
    return { reason: `Email provider did not answer: ${String(err)}`, temporary: true };
  }
}

/**
 * Sends one email. With RESEND_API_KEY set it calls the Resend HTTP API (no SMTP, no extra
 * dependency). Without a key it prints the message to the log in development so you can click
 * the link, and does nothing in production (so tokens never land in production logs).
 *
 * A temporary failure is tried again, so this can take seconds: call it through `runInBackground`.
 * All tries have one idempotency key, so the provider sends the email once even when a try that
 * seemed to fail had reached it.
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (!env.RESEND_API_KEY) {
    if (isProd) {
      logger.warn("Email not sent: RESEND_API_KEY is not set");
    } else {
      logger.info(`\n--- EMAIL to ${mail.to} ---\n${mail.subject}\n\n${mail.text}\n---`);
    }
    return;
  }

  const init: RequestInit = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    }),
  };
  let failure = await tryToSend(init);
  for (const delay of RETRY_DELAYS_MS) {
    if (!failure?.temporary) break;
    await wait(delay);
    failure = await tryToSend(init);
  }
  if (failure) throw new Error(failure.reason);
}
