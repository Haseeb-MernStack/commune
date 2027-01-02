import { env } from "../config/env.js";
import disposableDomainsList from "../data/disposableDomains.json" with { type: "json" };

/**
 * Blocks sign-ups from throwaway inbox services, using a list bundled with the app. No email
 * address (or any part of one) is sent to another service. Forwarding and privacy relays such as
 * Apple's Hide My Email are people protecting their address, not throwaway inboxes, and are not
 * on the list. `ALLOWED_EMAIL_DOMAINS` lets an operator allow a domain that is on it.
 */

/** Lowercases and removes trailing dots without a regular expression, so long input is cheap. */
function normalizeDomain(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 46) end--;
  return value.slice(0, end).trim().toLowerCase();
}

const DISPOSABLE_DOMAINS = toDomainSet(disposableDomainsList);

function extractDomain(email: string): string | null {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const domain = normalizeDomain(trimmed.slice(at + 1));
  // A domain name is at most 253 characters; anything longer is not one, and never worth walking.
  return domain && domain.length <= 253 ? domain : null;
}

/** True when the domain, or any parent domain of it, is in the set. */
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
    const normalized = normalizeDomain(value);
    if (normalized) set.add(normalized);
  }
  return set;
}

/**
 * True for an address on a known disposable domain. Matching ignores case, +tags, trailing dots
 * and subdomains (`a@sub.mailinator.com`), and skips domains on the allow-list.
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
