import sharp from "sharp";
import { badRequest } from "./errors.js";

export type ImageExt = "png" | "jpg" | "gif" | "webp";

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

/**
 * Identifies an image by its leading "magic bytes" instead of trusting the filename or the
 * Content-Type header, both of which the client controls. Returns null for anything else.
 */
export function detectImageType(buf: Buffer): ImageExt | null {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return "jpg";
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])) return "gif"; // GIF87a
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return "gif"; // GIF89a
  // WebP: "RIFF" <4 byte size> "WEBP"
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) {
    return "webp";
  }
  return null;
}

// Bound the decoded size as well as the multipart byte limit. This includes animation frames.
const MAX_IMAGE_PIXELS = 40_000_000;
const IMAGE_INPUT_OPTIONS = { animated: true, limitInputPixels: MAX_IMAGE_PIXELS } as const;
const PNG_SIGNATURE_SIZE = 8;
const PNG_DISPLAY_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "acTL",
  "fcTL",
  "fdAT",
  "tRNS",
  "bKGD",
  "cHRM",
  "gAMA",
  "iCCP",
  "sBIT",
  "sRGB",
  "pHYs",
  "cICP",
  "mDCv",
  "cLLi",
]);

function pngChunks(buffer: Buffer) {
  const chunks: { type: string; bytes: Buffer }[] = [];
  for (let offset = PNG_SIGNATURE_SIZE; offset + 12 <= buffer.length; ) {
    // Each chunk has a four-byte length, a four-byte type and a four-byte CRC.
    const end = offset + 12 + buffer.readUInt32BE(offset);
    if (end > buffer.length) break;
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    chunks.push({ type, bytes: buffer.subarray(offset, end) });
    if (type === "IEND") return chunks;
    offset = end;
  }
  throw new Error("Incomplete PNG");
}

async function stripAnimatedPng(
  buffer: Buffer,
  chunks: ReturnType<typeof pngChunks>,
  orientation: number,
) {
  const display = chunks
    .filter(({ type }) => PNG_DISPLAY_CHUNKS.has(type))
    .map(({ bytes }) => bytes);
  if (orientation > 1) {
    // Sharp cannot decode APNG frames. Keep their compressed pixels and write a fresh
    // EXIF orientation tag, without copying any EXIF or text chunks from the upload.
    const tag = await sharp({ create: { width: 1, height: 1, channels: 3, background: "white" } })
      .png()
      .withMetadata({ orientation })
      .toBuffer();
    const exif = pngChunks(tag).find(({ type }) => type === "eXIf");
    if (!exif) throw new Error("Could not write PNG orientation");
    display.splice(1, 0, exif.bytes);
  }
  return Buffer.concat([buffer.subarray(0, PNG_SIGNATURE_SIZE), ...display]);
}

/** Apply the photo's orientation and discard embedded location metadata before disk storage. */
export async function sanitizeImage(buffer: Buffer, ext: ImageExt): Promise<Buffer> {
  try {
    const image = sharp(buffer, IMAGE_INPUT_OPTIONS);
    const metadata = await image.metadata();
    if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) throw new Error("Image too large");
    if (ext === "png") {
      const chunks = pngChunks(buffer);
      if (chunks.some(({ type }) => type === "acTL")) {
        return await stripAnimatedPng(buffer, chunks, metadata.orientation ?? 1);
      }
    }
    const pages = metadata.pages ?? 1;
    if (ext === "webp" && pages > 1 && (metadata.orientation ?? 1) > 1) {
      // Quarter turns aren't supported on a stack of frames. Orient them individually.
      const frames: Buffer[] = [];
      for (let page = 0; page < pages; page += 1) {
        frames.push(
          await sharp(buffer, { ...IMAGE_INPUT_OPTIONS, animated: false, page })
            .autoOrient()
            .png()
            .toBuffer(),
        );
      }
      return await sharp(frames, { join: { animated: true } })
        .webp({ delay: metadata.delay, loop: metadata.loop })
        .toBuffer();
    }
    // Sharp removes EXIF, IPTC and XMP by default. Keep the input format, and all GIF/WebP frames.
    return await image.autoOrient().toBuffer();
  } catch {
    throw badRequest("We couldn't read that image. Try another photo.");
  }
}
