import net from "node:net";
import type { Request } from "express";

/** What is kept about the device a request came from. Reduced on purpose, see below. */
export interface ClientContext {
  /** Truncated address: a /24 for IPv4, a /48 for IPv6. Never the full address. */
  ip: string | null;
  /** "Browser on System", for example "Firefox on Windows". Never the raw user agent. */
  device: string;
}

/** 203.0.113.77 becomes 203.0.113.0/24; 2001:db8:1234:5678::1 becomes 2001:db8:1234::/48. */
export function truncateIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  // IPv4 mapped into IPv6 (::ffff:203.0.113.77) is an IPv4 address.
  const ip = raw.startsWith("::ffff:") && net.isIPv4(raw.slice(7)) ? raw.slice(7) : raw;
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split(".");
    return `${a}.${b}.${c}.0/24`;
  }
  if (net.isIPv6(ip)) {
    // Expand "::" so the first three groups are the right ones.
    const [head = "", tail = ""] = ip.split("::");
    const first = head ? head.split(":") : [];
    const last = tail ? tail.split(":") : [];
    const groups = ip.includes("::")
      ? [...first, ...Array<string>(Math.max(0, 8 - first.length - last.length)).fill("0"), ...last]
      : first;
    const keep = groups.slice(0, 3).map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""));
    return `${keep.join(":")}::/48`;
  }
  return null;
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, "Windows"],
  [/Android/, "Android"],
  [/iPhone|iPad|iPod/, "iOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

/** Reduces a user agent to "Browser on System". Anything not recognised becomes "Unknown". */
export function describeDevice(userAgent: string | undefined | null): string {
  const ua = (userAgent ?? "").slice(0, 400);
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? "Unknown device";
}

export function clientContext(req: Request): ClientContext {
  return { ip: truncateIp(req.ip), device: describeDevice(req.get("user-agent")) };
}
