# 0006. Plain-text posts rendered as React nodes

## Status

Accepted

## Context

`Post.content` is stored as plain text (see the data model in
[Architecture](../ARCHITECTURE.md)). Rendering it must not open an XSS hole.

## Decision

The web app renders post content as React nodes:
`apps/web/src/lib/highlight.tsx` splits the text and wraps matches in
`<mark>`, while "the text stays escaped by React and this never uses
dangerouslySetInnerHTML". A code search found no use of
`dangerouslySetInnerHTML` anywhere in the web app; the only hit is that
comment stating it is never used.

## Consequences

- No rich text or Markdown in posts.
- The XSS surface is limited to what React escaping already covers.

## Alternatives considered

- Markdown rendering with a sanitizer.
- Raw HTML posts.

## Links

- [`apps/web/src/lib/highlight.tsx`](../../apps/web/src/lib/highlight.tsx)
- [Architecture](../ARCHITECTURE.md)
