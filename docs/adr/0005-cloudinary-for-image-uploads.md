# 0005. Cloudinary for image uploads

## Status

Accepted

## Context

Uploads have to work without routing large files through a serverless
function, and the project still has to work without Cloudinary configured.

## Decision

- Photos are shrunk in the browser first: posts to 1600 px, profile photos
  to a 512 px square, as WebP. GIFs are uploaded as-is, max 4 MB.
- The API hands out a signed, single-use ticket (`POST /api/uploads/sign`).
- The browser uploads straight to Cloudinary, then
  `POST /api/uploads/complete` returns the `/uploads/<id>.<ext>` reference.
- The fallback is `POST /api/uploads` (4 MB limit, which fits Vercel's
  4.5 MB request limit).
- Without `CLOUDINARY_*`, uploads fall back to local disk, which does not
  work on Vercel.
- Files get random 128-bit names. Types are detected from leading bytes
  (PNG, JPEG, GIF, WebP); SVG and HTML are rejected.
- The local-disk path lives in `apps/api/src/services/uploadService.ts`
  (`saveImage`, `deleteUploadIfUnused`).

## Consequences

- Uploads do not pass through the API.
- A file uploaded but never attached stays on disk. Cleaning up unreferenced
  files older than a day is a future addition.

## Alternatives considered

- Uploads through the API only.
- S3 (same `saveImage`/`deleteUploadIfUnused` seam).
- Local disk only.

## Links

- [Architecture](../ARCHITECTURE.md)
