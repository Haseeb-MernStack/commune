/**
 * Cloudflare Web Analytics: cookieless, no personal profiles, no consent banner needed.
 * It only runs in production and only when VITE_CF_ANALYTICS_TOKEN is set, so local
 * development and forks never report to our dashboard. The token is a public identifier.
 */
const TOKEN = (import.meta.env.VITE_CF_ANALYTICS_TOKEN as string | undefined)?.trim();
const BEACON = "https://static.cloudflareinsights.com/beacon.min.js";

let added = false;

export function loadAnalytics(token: string | undefined = TOKEN, enabled = import.meta.env.PROD) {
  if (added || !enabled || !token || !/^[a-f0-9]{32}$/i.test(token)) return false;
  added = true;
  const add = () => {
    const script = document.createElement("script");
    script.defer = true;
    script.src = BEACON;
    script.setAttribute("data-cf-beacon", JSON.stringify({ token }));
    document.head.appendChild(script);
  };
  // Wait until the page has finished loading so analytics never competes with it.
  if (document.readyState === "complete") window.setTimeout(add, 0);
  else window.addEventListener("load", () => window.setTimeout(add, 0), { once: true });
  return true;
}

/** For tests only. */
export function resetAnalyticsForTest() {
  added = false;
}
