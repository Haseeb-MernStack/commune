import type { CheckoutResponse } from "@commune/shared";

/**
 * The sites that host our payment pages. A name also allows its subdomains.
 *
 * - lemonsqueezy.com: Lemon Squeezy, our payment provider. A store's checkout and customer portal
 *   are on its own subdomain (<store>.lemonsqueezy.com). If the store gets a custom domain, Lemon
 *   Squeezy uses that one in these addresses, so it has to be added here first.
 */
const BILLING_HOSTS = ["lemonsqueezy.com"];

/**
 * Whether the browser may be sent to this checkout or portal address: a page of the payment
 * provider over HTTPS, or a page of our own site, which the API answers with in mock mode.
 */
export function isAllowedBillingUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // The protocol is compared too, because a blob: address has the origin of the page that made it.
  const { protocol, origin } = window.location;
  if (parsed.protocol === protocol && parsed.origin === origin) return true;
  return (
    parsed.protocol === "https:" &&
    BILLING_HOSTS.some((host) => parsed.host === host || parsed.host.endsWith(`.${host}`))
  );
}

/** Sends the browser to the checkout or portal page the API returned, or throws if it may not. */
export function goToBillingPage({ url }: CheckoutResponse): void {
  if (!isAllowedBillingUrl(url)) {
    throw new Error("The payment page has an unexpected address, so we did not open it.");
  }
  window.location.assign(url);
}
