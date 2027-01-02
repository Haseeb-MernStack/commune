# 0004. Cursor pagination

## Status

Accepted

## Context

Feeds keep growing while people read them, so paging has to stay stable and
cheap as new posts arrive.

## Decision

- Every feed is cursor paginated and sorted by `_id`, with indexes
  (`models/Post.ts`) that let MongoDB read exactly one page.
- `GET /api/posts?cursor&limit` and `GET /api/posts/:id/comments?cursor&limit`.
- Like, bookmark and comment counts are stored counters, so a feed page never
  counts rows.

## Consequences

- No page drift when new posts arrive.
- Deep pages stay cheap.
- Clients must follow cursors; there is no "jump to page 9".

## Alternatives considered

- Offset pagination (`skip`/`limit`).
- Keyset on `createdAt`.

## Links

- [Architecture](../ARCHITECTURE.md)
