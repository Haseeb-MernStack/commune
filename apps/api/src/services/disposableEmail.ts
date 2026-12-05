import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import disposableDomainsList from "../data/disposableDomains.json";

const SEEREAL_CHECK_URL = "https://app.seereal.email/api/v1/check";
const SEEREAL_TIMEOUT_MS = 2000;

function stripTrailingDots(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  return value.slice(0, end);
}

const DISPOSABLE_DOMAINS = new Set(
  disposableDomainsList.map((d) => stripTrailingDots(d.trim().toLowerCase())).filter(Boolean),
);

function extractDomain(email: string): string | null {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const domain = stripTrailingDots(trimmed.slice(at + 1).toLowerCase());
  return domain || null;
}

function matchesDomainSet(domain: string, domains: ReadonlySet<string>): boolean {
  if (domains.size === 0) return false;
  let candidate = domain;
  while (true) {
    if (domains.has(candidate)) return true;
    const dot = candidate.indexOf(".");
    if (dot === -1) return false;
    candidate = candidate.slice(dot + 1);
  }
}

function toDomainSet(values: Iterable<string>): Set<string> {
  const set = new Set<string>();
  for (const value of values) {
    const normalized = stripTrailingDots(value.trim().toLowerCase());
    if (normalized) set.add(normalized);
  }
  return set;
}

/**
 * Checks an email address against the bundled disposable domain list, respecting
 * any allow-listed domains. Matches case-insensitively and covers subdomains and +tags.
 */
export function isDisposableEmail(
  email: string,
  allowList: Iterable<string> = env.ALLOWED_EMAIL_DOMAINS,
): boolean {
  const domain = extractDomain(email);
  if (!domain) return false;
  if (matchesDomainSet(domain, toDomainSet(allowList))) return false;
  return matchesDomainSet(domain, DISPOSABLE_DOMAINS);
}

/**
 * Checks an email address against the local list and, when SEEREAL_API_KEY is set,
 * runs a live check against SeeReal. Network errors and timeouts fail open so
 * sign-ups are never blocked by an external outage.
 */
export async function checkDisposableEmail(
  email: string,
  options?: { allowList?: Iterable<string>; apiKey?: string },
): Promise<boolean> {
  const domain = extractDomain(email);
  if (!domain) return false;

  const allowSet = toDomainSet(options?.allowList ?? env.ALLOWED_EMAIL_DOMAINS);
  if (matchesDomainSet(domain, allowSet)) return false;

  if (matchesDomainSet(domain, DISPOSABLE_DOMAINS)) return true;

  const apiKey = options?.apiKey !== undefined ? options.apiKey : env.SEEREAL_API_KEY;
  if (!apiKey) return false;

  try {
    const res = await fetch(SEEREAL_CHECK_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
      signal: AbortSignal.timeout(SEEREAL_TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "SeeReal disposable-email check failed; allowing signup");
      return false;
    }
    const data = (await res.json()) as { is_disposable?: boolean };
    return data.is_disposable === true;
  } catch (err) {
    logger.warn({ err }, "SeeReal disposable-email check timed out or errored; allowing signup");
    return false;
  }
}
