import { createHash } from "node:crypto";
import mongoose from "mongoose";
import type { NewsItemDTO, NewsTopic } from "@commune/shared";
import { logger } from "../config/logger.js";
import { NewsCache } from "../models/NewsCache.js";
import { cache } from "./cache.js";

/**
 * Live English news from the public RSS feeds of established publishers. Only the headline,
 * link, source name and time are used; every item links out to the publisher's own page.
 */
interface Feed {
  source: string;
  url: string;
}

export const FEEDS: Record<NewsTopic, Feed[]> = {
  top: [
    { source: "BBC News", url: "https://feeds.bbci.co.uk/news/rss.xml" },
    { source: "NPR", url: "https://feeds.npr.org/1001/rss.xml" },
    { source: "The Guardian", url: "https://www.theguardian.com/international/rss" },
    { source: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml" },
  ],
  world: [
    { source: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
    { source: "The Guardian", url: "https://www.theguardian.com/world/rss" },
    { source: "NPR", url: "https://feeds.npr.org/1004/rss.xml" },
  ],
  technology: [
    { source: "BBC News", url: "https://feeds.bbci.co.uk/news/technology/rss.xml" },
    { source: "The Guardian", url: "https://www.theguardian.com/uk/technology/rss" },
    { source: "NPR", url: "https://feeds.npr.org/1019/rss.xml" },
  ],
  business: [
    { source: "BBC News", url: "https://feeds.bbci.co.uk/news/business/rss.xml" },
    { source: "The Guardian", url: "https://www.theguardian.com/uk/business/rss" },
    { source: "NPR", url: "https://feeds.npr.org/1006/rss.xml" },
  ],
  sport: [
    { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/rss.xml" },
    { source: "The Guardian", url: "https://www.theguardian.com/uk/sport/rss" },
  ],
};

const FRESH_MS = 10 * 60 * 1000; // serve from cache for 10 minutes
// Between FRESH and this age, the older copy is served at once and refreshed behind the scenes,
// so nobody waits for the feeds. Older than this, the visitor waits for fresh headlines.
const SOFT_STALE_MS = 30 * 60 * 1000;
const STALE_MS = 6 * 60 * 60 * 1000; // if every feed fails, an older copy is still better than nothing
const MAX_ITEMS = 30;
const MAX_PER_SOURCE = 12;
const MAX_FEED_BYTES = 2_000_000;
const FETCH_TIMEOUT_MS = 3500;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
};

/** Removes CDATA wrappers and tags, decodes entities and collapses whitespace. */
export function cleanText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

function safeChar(code: number): string {
  try {
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  } catch {
    return "";
  }
}

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? m[1]! : null;
}

/** Accepts only absolute http(s) links, so a feed can never inject a javascript: URL. */
export function safeUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(cleanText(raw));
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Parses an RSS 2.0 or Atom document into items. Bad items are skipped, never thrown on. */
export function parseFeed(xml: string, source: string): NewsItemDTO[] {
  const items: NewsItemDTO[] = [];
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  for (const block of blocks) {
    const title = cleanText(tag(block, "title") ?? "");
    let link = safeUrl(tag(block, "link"));
    if (!link) {
      // Atom: <link href="..." rel="alternate" />
      const href = /<link[^>]*\shref=["']([^"']+)["'][^>]*>/i.exec(block);
      link = safeUrl(href ? href[1]! : null);
    }
    const dateRaw =
      tag(block, "pubDate") ??
      tag(block, "published") ??
      tag(block, "updated") ??
      tag(block, "dc:date");
    const time = dateRaw ? Date.parse(cleanText(dateRaw)) : NaN;
    if (!title || !link || Number.isNaN(time)) continue;
    items.push({
      id: createHash("sha1").update(link).digest("hex").slice(0, 16),
      title: title.slice(0, 240),
      link,
      source,
      publishedAt: new Date(time).toISOString(),
    });
  }
  return items;
}

async function fetchFeed(feed: Feed): Promise<NewsItemDTO[]> {
  const res = await fetch(feed.url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent": "CommuneNewsBot/1.0 (+https://commune-mu.vercel.app)",
      Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_FEED_BYTES) throw new Error("feed too large");
  const xml = (await res.text()).slice(0, MAX_FEED_BYTES);
  return parseFeed(xml, feed.source).slice(0, MAX_PER_SOURCE);
}

/** Newest first, one entry per headline, capped. */
export function mergeItems(lists: NewsItemDTO[][], now = Date.now()): NewsItemDTO[] {
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((i) => Date.parse(i.publishedAt) <= now + 10 * 60 * 1000) // ignore far-future dates
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((i) => {
      const key = i.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_ITEMS);
}

interface CacheEntry {
  items: NewsItemDTO[];
  at: number;
}
const memory = new Map<NewsTopic, CacheEntry>();
const inFlight = new Map<NewsTopic, Promise<NewsItemDTO[]>>();

export function clearNewsCache() {
  memory.clear();
  inFlight.clear();
}

// ---- The copy shared by all server instances ----
// With a shared Redis (see services/cache.ts) the copy lives there, which keeps these reads and
// writes off the database. Without Redis it lives in MongoDB, as before. Either way it is skipped
// when it cannot be reached, and the visitor then gets the publishers' feeds.
const dbReady = () => mongoose.connection.readyState === 1;
const sharedKey = (topic: NewsTopic) => `news:${topic}`;

async function readShared(topic: NewsTopic): Promise<CacheEntry | null> {
  if (cache.shared) {
    const hit = await cache.get<CacheEntry>(sharedKey(topic));
    if (hit && Array.isArray(hit.items) && typeof hit.at === "number") return hit;
    // Not in Redis (new database, expired or unreachable): the older database copy is still
    // better than waiting for the publishers' feeds.
  }
  if (!dbReady()) return null;
  try {
    const doc = await NewsCache.findOne({ topic }).lean();
    if (!doc || !Array.isArray(doc.items)) return null;
    return { items: doc.items as NewsItemDTO[], at: new Date(doc.fetchedAt).getTime() };
  } catch (err) {
    logger.warn({ err: String(err), topic }, "Could not read the shared news cache");
    return null;
  }
}

async function writeShared(topic: NewsTopic, items: NewsItemDTO[], at: number): Promise<void> {
  if (cache.shared) {
    // Kept as long as an old copy is still allowed to be served when every feed is down.
    await cache.set(sharedKey(topic), { items, at }, STALE_MS / 1000);
    return;
  }
  if (!dbReady()) return;
  try {
    await NewsCache.updateOne(
      { topic },
      { $set: { items, fetchedAt: new Date(at) } },
      { upsert: true },
    );
  } catch (err) {
    logger.warn({ err: String(err), topic }, "Could not save the shared news cache");
  }
}

async function refresh(topic: NewsTopic): Promise<NewsItemDTO[]> {
  const results = await Promise.allSettled(FEEDS[topic].map(fetchFeed));
  const lists: NewsItemDTO[][] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") lists.push(r.value);
    else logger.warn({ feed: FEEDS[topic][i]!.url, err: String(r.reason) }, "News feed failed");
  });
  const items = mergeItems(lists);
  if (items.length === 0) throw new Error("No news feeds could be read");
  const at = Date.now();
  memory.set(topic, { items, at });
  await writeShared(topic, items, at);
  return items;
}

/** One refresh at a time per topic, however many visitors ask. */
function startRefresh(topic: NewsTopic): Promise<NewsItemDTO[]> {
  let pending = inFlight.get(topic);
  if (!pending) {
    pending = refresh(topic).finally(() => inFlight.delete(topic));
    inFlight.set(topic, pending);
  }
  return pending;
}

/**
 * Fastest copy wins: this instance's memory, then the copy shared through Redis or the database, and only
 * then the publishers' feeds. A copy that is a little old is still returned immediately while a
 * refresh runs in the background.
 */
export async function getNews(topic: NewsTopic): Promise<NewsItemDTO[]> {
  let hit = memory.get(topic);
  if (!hit || Date.now() - hit.at >= FRESH_MS) {
    const shared = await readShared(topic);
    if (shared && (!hit || shared.at > hit.at)) {
      hit = shared;
      memory.set(topic, shared);
    }
  }

  if (hit) {
    const age = Date.now() - hit.at;
    if (age < FRESH_MS) return hit.items;
    if (age < SOFT_STALE_MS) {
      startRefresh(topic).catch((err) =>
        logger.warn({ err: String(err), topic }, "Background news refresh failed"),
      );
      return hit.items;
    }
  }

  try {
    return await startRefresh(topic);
  } catch (err) {
    // If every feed is down, an older copy (up to 6 hours) is better than an error.
    if (hit && Date.now() - hit.at < STALE_MS) return hit.items;
    throw err;
  }
}
