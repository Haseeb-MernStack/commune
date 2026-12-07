# 0001. Serverless API and separate realtime service

## Status

Accepted

## Context

The API runs as Vercel serverless functions, and a serverless function cannot
keep a WebSocket open. Realtime updates still need a persistent connection.

## Decision

Socket.IO runs as a small always-on Node service in `apps/realtime`, with a
Render blueprint (`render.yaml`) included. The API pushes events to it with
`POST /internal/emit` and `REALTIME_SECRET`. The realtime service holds no
database credentials. REST stays the source of truth: the API owns the data,
and realtime only delivers events. If realtime is down, the app falls back to
polling.

## Consequences

- A free Render instance sleeps after ~15 minutes idle, and the first
  connection after that takes ~1 minute.
- One instance only: running several needs the Socket.IO Redis adapter and
  sticky sessions.
- Messages are not end-to-end encrypted.
- A suspended user with a still-valid token (up to 15 minutes) can reconnect
  but cannot send.

## Alternatives considered

- Long-polling or SSE only.
- WebSockets inside the API (impossible on serverless).
- A managed realtime service.

## Links

- [Realtime](../REALTIME.md)
- [`apps/realtime`](../../apps/realtime)
- [`render.yaml`](../../render.yaml)
