# Architecture decision records

This folder holds the architecture decision records (ADRs) for Commune: short
notes that record why the project is shaped the way it is, with the honest
consequences and the alternatives that were considered. Each record is under
one page.

## Process

- Records are numbered in order: `0001-....md`, `0002-....md`, and so on.
- A record is `Proposed` while its pull request is open, and `Accepted` once
  the pull request is merged.
- A record is immutable once Accepted: never edit it in place. To change a
  decision, write a NEW record that supersedes it, and mark the old record
  `Superseded` with a link to the replacing record.
- A pull request that changes a boundary should add or update a record.

## Template

````markdown
# 0001. Title of the decision

## Status

Proposed

## Context

Why this decision was needed.

## Decision

What was decided.

## Consequences

What follows from the decision, good and bad.

## Alternatives considered

What else was on the table, and why it was not chosen.

## Links

- [Related doc](../ARCHITECTURE.md)
````

Status values are `Proposed`, `Accepted`, or `Superseded` (with a link to the
replacing record).

## Index

| Number | Title                                                                                               | Status   | Summary                                                   |
| ------ | --------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------- |
| 0001   | [Serverless API and separate realtime service](0001-serverless-api-and-separate-realtime-service.md) | Accepted | Serverless API plus a small always-on Socket.IO service.  |
| 0002   | [MongoDB Atlas free tier](0002-mongodb-atlas-free-tier.md)                                           | Accepted | Free M0 cluster: 500 connections, 5 s query limit.       |
| 0003   | [Cookie and short-lived access token](0003-cookie-and-short-lived-access-token.md)                   | Accepted | Short-lived token in memory; rotating refresh cookie.     |
| 0004   | [Cursor pagination](0004-cursor-pagination.md)                                                       | Accepted | Cursor pagination on `_id` for every feed.                |
| 0005   | [Cloudinary for image uploads](0005-cloudinary-for-image-uploads.md)                                 | Accepted | Direct-to-Cloudinary uploads with a signed ticket.        |
| 0006   | [Plain-text posts rendered as React nodes](0006-plain-text-posts-rendered-as-react-nodes.md)         | Accepted | Plain-text posts rendered as React nodes.                 |
| 0007   | [Versioned migration runner](0007-versioned-migration-runner.md)                                     | Accepted | Numbered migrations that run once, in order.              |
