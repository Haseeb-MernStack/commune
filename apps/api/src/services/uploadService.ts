import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { uploadUrlSchema, type UploadTicket } from "@commune/shared";
import { env, isProd } from "../config/env.js";
import { logger } from "../config/logger.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { AppError, badRequest } from "../utils/errors.js";
import { sanitizeImage, type ImageExt } from "../utils/images.js";

/**
 * Storage layer. Two backends, chosen by environment variables:
 *
 *  - local disk (default): files live in UPLOAD_DIR and are served by Express.
 *  - Cloudinary (when CLOUDINARY_* are all set): files are uploaded to Cloudinary and
 *    /uploads/<name> redirects there.
 *
 * Either way the app stores and returns the same "/uploads/<id>.<ext>" reference, so nothing
 * outside this file knows which backend is in use. To add S3 or another provider, add a branch
 * to saveStored / removeStored.
 */
export const uploadDir = path.resolve(process.cwd(), env.UPLOAD_DIR);

const cloud =
  env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
    ? {
        // Trim: a stray space or newline pasted into the host's env form breaks every signature.
        name: env.CLOUDINARY_CLOUD_NAME.trim(),
        key: env.CLOUDINARY_API_KEY.trim(),
        secret: env.CLOUDINARY_API_SECRET.trim(),
      }
    : null;

export const usesCloudStorage = cloud !== null;
const FOLDER = "commune";
// Cloudinary applies EXIF orientation when transforming an image. This incoming flag
// also clears location metadata from the stored original, before delivery transformations.
const UPLOAD_TRANSFORMATION = "fl_force_strip";

if (isProd && !cloud) {
  logger.warn(
    "Uploads are stored on local disk. On hosts with an ephemeral disk they disappear on " +
      "every restart; set the CLOUDINARY_* variables or mount a persistent volume.",
  );
}

/** Cloudinary request signature: SHA-1 of the sorted "key=value" pairs joined by & plus the secret. */
export function cloudinarySignature(params: Record<string, string>, secret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  // SHA-1 is what Cloudinary's upload API requires here; it is a request signature checked by
  // Cloudinary, not password hashing or anything protecting stored data.
  // codeql[js/weak-cryptographic-algorithm]
  return crypto
    .createHash("sha1")
    .update(toSign + secret)
    .digest("hex");
}

/**
 * Public delivery URL for a stored file name like "<id>.png". f_auto and q_auto let Cloudinary
 * pick the best format and quality for each browser.
 */
export function cloudImageUrl(fileName: string, square?: number, width?: number): string {
  if (!cloud) throw new Error("Cloud storage is not configured");
  const id = fileName.replace(/\.[a-z]+$/, "");
  return `https://res.cloudinary.com/${cloud.name}/image/upload/${imageTransform(square, width)}/${FOLDER}/${id}`;
}

/** Sizes a profile photo may be requested at (?s=): small ones load fast in lists and comments. */
export const AVATAR_SIZES = [64, 128, 256, 512];

/** Widths a post picture may be requested at (?w=), so a phone does not download a 1600px photo. */
export const POST_WIDTHS = [480, 800, 1200];

/**
 * Cloudinary transformation: automatic format and quality, and for a profile photo a square crop
 * centred on the face at the requested size. A post picture can be limited to a width, which only
 * ever makes it smaller (c_limit).
 */
export function imageTransform(square?: number, width?: number): string {
  if (square && AVATAR_SIZES.includes(square)) {
    return `c_fill,g_face,w_${square},h_${square},f_auto,q_auto`;
  }
  if (width && POST_WIDTHS.includes(width)) return `c_limit,w_${width},f_auto,q_auto`;
  return "f_auto,q_auto";
}

async function saveStored(name: string, buffer: Buffer): Promise<void> {
  if (!cloud) {
    await fs.mkdir(uploadDir, { recursive: true });
    await fs.writeFile(path.join(uploadDir, name), buffer, { flag: "wx" });
    return;
  }

  const publicId = `${FOLDER}/${name.replace(/\.[a-z]+$/, "")}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const params = { public_id: publicId, timestamp, transformation: UPLOAD_TRANSFORMATION };
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(buffer)]), name);
  form.set("api_key", cloud.key);
  for (const [key, value] of Object.entries(params)) form.set(key, value);
  form.set("signature", cloudinarySignature(params, cloud.secret));

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud.name}/image/upload`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const text = await res.text();
    logger.error({ status: res.status, body: text }, "Cloudinary upload failed");
    // The provider's reason stays in the server log; the browser only gets a generic message.
    throw new AppError(502, "Image storage is unavailable, try again later");
  }
}

async function removeStored(name: string): Promise<void> {
  if (!cloud) {
    await fs.rm(path.join(uploadDir, name), { force: true });
    return;
  }

  const publicId = `${FOLDER}/${name.replace(/\.[a-z]+$/, "")}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = new URLSearchParams({
    public_id: publicId,
    timestamp,
    api_key: cloud.key,
    signature: cloudinarySignature({ public_id: publicId, timestamp }, cloud.secret),
  });
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud.name}/image/destroy`, {
    method: "POST",
    body,
  });
  if (!res.ok) throw new Error(`Cloudinary delete failed (${res.status})`);
}

/**
 * Direct uploads: the browser sends the file straight to Cloudinary, so large photos never
 * pass through (and cannot be rejected by) the serverless function. The API only hands out a
 * short-lived signed ticket for one random file name, then confirms the result.
 * Without Cloudinary the client falls back to the normal multipart upload.
 */
export function createUploadTicket(): UploadTicket {
  if (!cloud) return { mode: "server" };
  const id = crypto.randomBytes(16).toString("hex");
  const publicId = `${FOLDER}/${id}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const allowedFormats = "png,jpg,gif,webp";
  return {
    mode: "direct",
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloud.name}/image/upload`,
    apiKey: cloud.key,
    timestamp,
    publicId,
    allowedFormats,
    transformation: UPLOAD_TRANSFORMATION,
    signature: cloudinarySignature(
      {
        allowed_formats: allowedFormats,
        public_id: publicId,
        timestamp,
        transformation: UPLOAD_TRANSFORMATION,
      },
      cloud.secret,
    ),
  };
}

/** Checks that the file really exists in storage and returns the reference the app stores. */
export async function confirmDirectUpload(id: string, format: string): Promise<string> {
  if (!cloud) throw badRequest("Direct uploads are not enabled");
  // `id` and `format` come from the browser and end up in a URL we fetch, so only accept the
  // exact shapes we hand out ourselves (32 hex characters, a known image format).
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw badRequest("Invalid upload id");
  if (!["png", "jpg", "jpeg", "gif", "webp"].includes(format))
    throw badRequest("Invalid image format");
  const ext = format === "jpeg" ? "jpg" : format;
  let ok = false;
  try {
    const res = await fetch(
      `https://res.cloudinary.com/${cloud.name}/image/upload/${FOLDER}/${id}`,
      {
        method: "HEAD",
        signal: AbortSignal.timeout(8000),
      },
    );
    ok = res.ok;
  } catch (err) {
    logger.warn({ err: String(err) }, "Could not verify direct upload");
  }
  if (!ok) throw badRequest("We could not find the uploaded image, please try again");
  return `/uploads/${id}.${ext}`;
}

export async function saveImage(buffer: Buffer, ext: ImageExt): Promise<string> {
  // Random name: never use the client's filename.
  const name = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
  await saveStored(name, cloud ? buffer : await sanitizeImage(buffer, ext));
  return `/uploads/${name}`;
}

/**
 * Deletes an uploaded file, but only if no post or profile still references it.
 * The reference check also stops someone from deleting another user's image by attaching
 * its (public) URL to their own post and then deleting that post.
 */
/**
 * The same as deleteUploadIfUnused for many images at once: two queries find which ones are still
 * used, whatever the number of images, then the unused files are removed.
 */
export async function deleteUploadsIfUnused(urls: (string | null | undefined)[]): Promise<void> {
  const candidates = [
    ...new Set(urls.filter((u): u is string => !!u && uploadUrlSchema.safeParse(u).success)),
  ];
  if (candidates.length === 0) return;
  try {
    const [byPosts, byUsers] = await Promise.all([
      Post.distinct("imageUrl", { imageUrl: { $in: candidates } }),
      User.distinct("avatarUrl", { avatarUrl: { $in: candidates } }),
    ]);
    const used = new Set<unknown>([...byPosts, ...byUsers]);
    await Promise.all(
      candidates
        .filter((url) => !used.has(url))
        .map((url) =>
          removeStored(path.basename(url)).catch((err: unknown) =>
            logger.warn({ err, url }, "Failed to delete upload"),
          ),
        ),
    );
  } catch (err) {
    logger.warn({ err }, "Failed to delete uploads");
  }
}

export async function deleteUploadIfUnused(url: string | null | undefined): Promise<void> {
  if (!url || !uploadUrlSchema.safeParse(url).success) return;
  try {
    const [usedByPost, usedByUser] = await Promise.all([
      Post.exists({ imageUrl: url }),
      User.exists({ avatarUrl: url }),
    ]);
    if (usedByPost || usedByUser) return;
    await removeStored(path.basename(url));
  } catch (err) {
    logger.warn({ err, url }, "Failed to delete upload");
  }
}
