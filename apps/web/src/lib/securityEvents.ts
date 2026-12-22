import type { SecurityEventType } from "@commune/shared";

const LABELS: Record<SecurityEventType, string> = {
  account_created: "Account created",
  sign_in: "Signed in",
  password_reset: "Password reset, all sessions signed out",
  email_verified: "Email address verified",
  account_locked: "Locked for 15 minutes after too many wrong passwords",
  token_created: "Access token created",
  token_used: "Access token used",
  token_revoked: "Access token revoked",
  refresh_reuse: "A used sign-in token was replayed, so that session was ended",
};

/** What a security event says, in plain words. */
export function describeSecurityEvent(type: SecurityEventType): string {
  return LABELS[type] ?? "Account activity";
}

/** "Wed, 2 Dec 2026, 14:05": exact, because the person is trying to recognise a moment. */
export function formatEventTime(iso: string, locale?: string): string {
  return new Date(iso).toLocaleString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
