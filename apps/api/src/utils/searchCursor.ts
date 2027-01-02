import { badRequest } from "./errors.js";

/** How many pages one search may go: enough for people, a wall for crawlers. */
export const SEARCH_MAX_PAGES = 10;

/** Where the next page of post results starts: after this text score and post id. */
export interface PostSearchCursor {
  score: number;
  id: string;
  /** Pages already returned, to stop at SEARCH_MAX_PAGES. */
  depth: number;
}

/** Where the next page of people results starts: after this username. */
export interface UserSearchCursor {
  username: string;
  depth: number;
}

/** Cursors are opaque to clients: base64url JSON, checked on the way back in. */
export function encodeCursor(cursor: PostSearchCursor | UserSearchCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decode(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (value && typeof value === "object") return value as Record<string, unknown>;
  } catch {
    /* falls through to the error below */
  }
  throw badRequest("Invalid cursor");
}

const isDepth = (d: unknown): d is number =>
  typeof d === "number" && Number.isInteger(d) && d >= 1 && d < SEARCH_MAX_PAGES;

export function decodePostCursor(raw: string): PostSearchCursor {
  const c = decode(raw);
  if (
    typeof c.score !== "number" ||
    !Number.isFinite(c.score) ||
    typeof c.id !== "string" ||
    !/^[a-f0-9]{24}$/.test(c.id) ||
    !isDepth(c.depth)
  ) {
    throw badRequest("Invalid cursor");
  }
  return { score: c.score, id: c.id, depth: c.depth };
}

export function decodeUserCursor(raw: string): UserSearchCursor {
  const c = decode(raw);
  if (typeof c.username !== "string" || c.username.length > 50 || !isDepth(c.depth)) {
    throw badRequest("Invalid cursor");
  }
  return { username: c.username, depth: c.depth };
}
