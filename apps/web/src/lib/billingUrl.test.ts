import { describe, expect, it } from "vitest";
import { isAllowedBillingUrl } from "./billingUrl";

describe("isAllowedBillingUrl", () => {
  it.each([
    "https://shop.lemonsqueezy.com/checkout/custom/abc?signature=123",
    "https://shop.lemonsqueezy.com/billing?expires=1&signature=2",
    "https://lemonsqueezy.com/billing",
    "HTTPS://Shop.LemonSqueezy.com/billing",
  ])("allows the payment provider: %s", (url) => {
    expect(isAllowedBillingUrl(url)).toBe(true);
  });

  it("allows our own site, which mock mode uses", () => {
    expect(isAllowedBillingUrl(`${window.location.origin}/plus?welcome=1`)).toBe(true);
  });

  it.each([
    "https://evil.example/checkout",
    "https://lemonsqueezy.com.evil.example/checkout",
    "https://evillemonsqueezy.com/checkout",
    "https://evil.example/lemonsqueezy.com",
    "https://evil.example/?next=https://shop.lemonsqueezy.com",
    "https://shop.lemonsqueezy.com@evil.example/checkout",
    "https://evil.example\\@shop.lemonsqueezy.com/checkout",
    "https://shop.lemonsqueezy.com:8443/checkout",
  ])("refuses another host: %s", (url) => {
    expect(isAllowedBillingUrl(url)).toBe(false);
  });

  it.each([
    "http://shop.lemonsqueezy.com/checkout",
    "javascript:alert(1)",
    "javascript://shop.lemonsqueezy.com/%0Aalert(1)",
    "data:text/html,<script>alert(1)</script>",
    `blob:${window.location.origin}/0b1c`,
    "ftp://shop.lemonsqueezy.com/checkout",
  ])("refuses another scheme: %s", (url) => {
    expect(isAllowedBillingUrl(url)).toBe(false);
  });

  it.each(["", "not an address", "/plus", "//shop.lemonsqueezy.com/checkout"])(
    "refuses something that is not a full address: %j",
    (url) => {
      expect(isAllowedBillingUrl(url)).toBe(false);
    },
  );
});
