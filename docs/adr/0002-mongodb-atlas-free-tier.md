# 0002. MongoDB Atlas free tier

## Status

Accepted

## Context

The database is a free MongoDB Atlas M0 cluster. It is shared, throttles
operations, and allows 500 connections in total, so the API has to stay
inside those limits.

## Decision

- Each serverless instance keeps a small connection pool (`MONGODB_MAX_POOL`,
  default 10). Total connections are roughly instances times pool size.
- Network access is `0.0.0.0/0` because Vercel IPs change.
- Every query has a time limit (`DB_QUERY_MAX_TIME_MS`, default 5000 ms), and
  a timed-out query answers 503.

## Consequences

- Move to a dedicated tier (M10+) before a launch.
- Under load, lower `MONGODB_MAX_POOL` (for example to 5) rather than raising
  the cluster limit.
- The numbers here are planning guidance: nothing here has been load tested.

## Alternatives considered

- Self-hosted MongoDB.
- A different database.

## Links

- [Database](../DATABASE.md)
