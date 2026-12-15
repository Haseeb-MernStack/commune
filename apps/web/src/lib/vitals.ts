import type { SlowInteractionInput } from "@commune/shared";
import { API_BASE } from "./api";

/**
 * Reports the slowest interaction (click, tap or key press) of a page view, with the scripts that
 * were running at the time, so a slow "Interaction to Next Paint" can be traced to the code that
 * caused it. Only a small share of page views take part, only in production, and it never throws.
 *
 * Privacy: the report holds the route pattern (`/posts/:id`, never the real address or query), a
 * tag plus at most one `data-` attribute of the element (never its text), durations, and the
 * address and function name of scripts (no query string). No account, no content, no cookies are
 * read. Chromium browsers also supply the script details; others send only the interaction.
 */

/** Interactions faster than this are fine and are not reported ("good" INP is under 200 ms). */
export const REPORT_THRESHOLD_MS = 200;
/** The share of page views that take part when `VITE_VITALS_SAMPLE_RATE` is not set. */
export const DEFAULT_SAMPLE_RATE = 0.05;
const MAX_FRAMES = 30;
const MAX_SCRIPTS = 3;
/** The only data attributes that are described; they hold fixed names written in our code. */
const DATA_ATTRIBUTES = ["data-testid", "data-action", "data-component"] as const;

interface ScriptTiming {
  sourceURL?: string;
  sourceFunctionName?: string;
  duration: number;
}
interface FrameTiming {
  startTime: number;
  duration: number;
  scripts?: ScriptTiming[];
}
interface EventTimingEntry {
  startTime: number;
  duration: number;
  interactionId?: number;
  target?: Node | null;
}

/** Whether this page view takes part, from the configured rate (0 to 1). */
export function isSampled(rate: unknown, random: () => number = Math.random): boolean {
  const n = typeof rate === "string" && rate.trim() !== "" ? Number(rate) : DEFAULT_SAMPLE_RATE;
  if (!Number.isFinite(n) || n <= 0) return false;
  return n >= 1 || random() < n;
}

/** Keeps only characters the API accepts, and cuts the text to `max`. */
function clean(value: string, max: number): string {
  return value.replace(/[^\w\-.:/@#[\]="' ]/g, "").slice(0, max);
}

/** The route pattern for a path, so reports never carry a username, id or community name. */
export function routePattern(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] ?? "/";
  const patterns: Array<[RegExp, string]> = [
    [/^\/posts\/[^/]+$/, "/posts/:id"],
    [/^\/u\/[^/]+\/followers$/, "/u/:username/followers"],
    [/^\/u\/[^/]+\/following$/, "/u/:username/following"],
    [/^\/u\/[^/]+$/, "/u/:username"],
    [/^\/c\/[^/]+\/members$/, "/c/:slug/members"],
    [/^\/c\/[^/]+$/, "/c/:slug"],
    [/^\/messages\/[^/]+$/, "/messages/:id"],
  ];
  for (const [re, name] of patterns) if (re.test(path)) return name;
  return clean(path, 100) || "/";
}

/** A tag and at most one fixed data attribute, never the element's text. */
export function describeTarget(node: Node | null | undefined): string {
  if (!node || node.nodeType !== 1) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  for (const attr of DATA_ATTRIBUTES) {
    const value = el.getAttribute(attr);
    if (!value) continue;
    // The value loses quotes and brackets too, so it cannot break out of its own quotes.
    const safe = value.replace(/[^\w\-.:/@# ]/g, "").slice(0, 40);
    if (safe) return clean(`${tag}[${attr}="${safe}"]`, 80);
  }
  return clean(tag, 80);
}

/** A script address without its query string or fragment. */
export function scriptSource(url: string | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url, window.location.href);
    return clean(`${parsed.origin}${parsed.pathname}`, 200);
  } catch {
    return "";
  }
}

/** The slowest scripts of the frames that overlapped the interaction, slowest first. */
export function attributeScripts(
  frames: FrameTiming[],
  from: number,
  to: number,
): SlowInteractionInput["scripts"] {
  const scripts: SlowInteractionInput["scripts"] = [];
  for (const frame of frames) {
    if (frame.startTime > to || frame.startTime + frame.duration < from) continue;
    for (const s of frame.scripts ?? []) {
      const source = scriptSource(s.sourceURL);
      if (!source) continue;
      scripts.push({
        source,
        function: clean(s.sourceFunctionName ?? "", 100),
        duration: Math.round(s.duration),
      });
    }
  }
  return scripts.sort((a, b) => b.duration - a.duration).slice(0, MAX_SCRIPTS);
}

/** Starts watching. Call once at startup; returns a function that stops it (used by tests). */
export function installVitalsReporting(): () => void {
  const off = () => undefined;
  if (!import.meta.env.PROD) return off;
  try {
    if (typeof PerformanceObserver === "undefined" || typeof navigator === "undefined") return off;
    if (!isSampled(import.meta.env.VITE_VITALS_SAMPLE_RATE)) return off;
    return watch();
  } catch {
    return off; // reporting must never cause an error
  }
}

/** The observers and the one report per page view. Exported for tests. */
export function watch(send: (payload: SlowInteractionInput) => void = beacon): () => void {
  const frames: FrameTiming[] = [];
  let worst: { duration: number; start: number; target: string; route: string } | null = null;
  let sent = false;
  const observers: PerformanceObserver[] = [];

  const observe = (type: string, onEntries: (entries: PerformanceEntryList) => void, init = {}) => {
    try {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      const observer = new PerformanceObserver((list) => onEntries(list.getEntries()));
      observer.observe({ type, buffered: true, ...init } as PerformanceObserverInit);
      observers.push(observer);
    } catch {
      /* this browser does not support the entry type */
    }
  };

  observe("long-animation-frame", (entries) => {
    for (const e of entries as unknown as FrameTiming[]) {
      frames.push(e);
      if (frames.length > MAX_FRAMES) frames.shift();
    }
  });
  observe(
    "event",
    (entries) => {
      for (const e of entries as unknown as EventTimingEntry[]) {
        if (!e.interactionId || (worst && e.duration <= worst.duration)) continue;
        worst = {
          duration: e.duration,
          start: e.startTime,
          target: describeTarget(e.target),
          route: routePattern(window.location.pathname),
        };
      }
    },
    { durationThreshold: 40 },
  );

  const report = () => {
    if (sent || !worst || worst.duration < REPORT_THRESHOLD_MS) return;
    sent = true;
    send({
      route: worst.route,
      target: worst.target,
      duration: Math.min(60_000, Math.round(worst.duration)),
      scripts: attributeScripts(frames, worst.start, worst.start + worst.duration),
    });
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") report();
  };
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("pagehide", report);

  return () => {
    observers.forEach((o) => o.disconnect());
    document.removeEventListener("visibilitychange", onHidden);
    window.removeEventListener("pagehide", report);
  };
}

function beacon(payload: SlowInteractionInput): void {
  try {
    const body = new Blob([JSON.stringify(payload)], { type: "application/json" });
    if (navigator.sendBeacon?.(`${API_BASE}/vitals/slow-interactions`, body)) return;
    void fetch(`${API_BASE}/vitals/slow-interactions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* reporting must never cause another error */
  }
}
