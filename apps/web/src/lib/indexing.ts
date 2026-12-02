/**
 * Which screens may appear in search engines. Public pages (feed, profiles, posts, news) stay
 * indexable; signed-in and account screens ask not to be indexed or followed.
 */
const PRIVATE_PREFIXES = [
  "/messages",
  "/settings",
  "/notifications",
  "/admin",
  "/saved",
  "/login",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
];

export const ROBOTS_PUBLIC = "index, follow, noai, noimageai";
export const ROBOTS_PRIVATE = "noindex, nofollow, noai, noimageai";

export function isPrivateRoute(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function robotsFor(pathname: string): string {
  return isPrivateRoute(pathname) ? ROBOTS_PRIVATE : ROBOTS_PUBLIC;
}

/** Sets the robots meta tag for a route, creating it when the page does not have one yet. */
export function applyRobotsMeta(pathname: string) {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "robots";
    document.head.appendChild(meta);
  }
  meta.content = robotsFor(pathname);
}
