import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostSchema, updateProfileSchema, uploadUrlSchema } from "@commune/shared";
import { createApp } from "../app.js";
import { uploadDir } from "../services/uploadService.js";
import { detectImageType } from "../utils/images.js";
import { signAccessToken } from "../utils/tokens.js";
import { mockUser } from "./helpers.js";

const app = createApp();
const token = signAccessToken("507f1f77bcf86cd799439011");
const auth = { Authorization: `Bearer ${token}` };
const uploadedFiles: string[] = [];
const fixture = (filename: string) =>
  fs.readFile(new URL(`./fixtures/${filename}`, import.meta.url));
const hasGpsPointer = (exif: Buffer | undefined) =>
  exif?.includes(Buffer.from([0x88, 0x25, 0, 4])) ||
  exif?.includes(Buffer.from([0x25, 0x88, 4, 0])) ||
  false;

async function uploadAndDownload(buffer: Buffer, filename: string) {
  const upload = await request(app).post("/api/uploads").set(auth).attach("file", buffer, filename);
  expect(upload.status).toBe(201);
  expect(uploadUrlSchema.safeParse(upload.body.url).success).toBe(true);
  uploadedFiles.push(path.join(uploadDir, path.basename(upload.body.url)));
  const download = await request(app).get(upload.body.url);
  expect(download.status).toBe(200);
  expect(Buffer.isBuffer(download.body)).toBe(true);
  return download;
}

// Minimal buffers that start with each format's real signature.
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32),
]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(32)]);
const webp = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.alloc(4),
  Buffer.from("WEBP"),
  Buffer.alloc(16),
]);

// requireActive looks the user up in the database; tests have none, so return an active user.
beforeEach(() => {
  mockUser({ role: "user", banned: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await Promise.all(uploadedFiles.map((file) => fs.rm(file, { force: true })));
});

describe("detectImageType", () => {
  it("recognizes png, jpeg, gif and webp by their signatures", () => {
    expect(detectImageType(png)).toBe("png");
    expect(detectImageType(jpg)).toBe("jpg");
    expect(detectImageType(gif)).toBe("gif");
    expect(detectImageType(webp)).toBe("webp");
  });

  it("rejects text, html, svg and empty buffers", () => {
    expect(detectImageType(Buffer.from("hello world"))).toBeNull();
    expect(detectImageType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(
      detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    ).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe("POST /api/uploads", () => {
  it("requires authentication", async () => {
    const res = await request(app).post("/api/uploads").attach("file", png, "a.png");
    expect(res.status).toBe(401);
  });

  it("returns 400 when no file is sent", async () => {
    const res = await request(app).post("/api/uploads").set(auth);
    expect(res.status).toBe(400);
  });

  it("rejects a non-image even if it is named .png", async () => {
    const res = await request(app)
      .post("/api/uploads")
      .set(auth)
      .attach("file", Buffer.from("not really an image"), {
        filename: "evil.png",
        contentType: "image/png",
      });
    expect(res.status).toBe(400);
  });

  it("rejects files over 4 MB", async () => {
    const big = Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]);
    const res = await request(app).post("/api/uploads").set(auth).attach("file", big, "big.png");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/4 MB/);
  });

  it("stores a valid image under a random name and serves it back", async () => {
    const validPng = await sharp({
      create: { width: 1, height: 1, channels: 3, background: "white" },
    })
      .png()
      .toBuffer();
    const served = await uploadAndDownload(validPng, "photo.png");
    const savedFile = uploadedFiles.at(-1)!;
    expect(path.basename(savedFile)).toMatch(/^[a-f0-9]{32}\.png$/);
    const onDisk = await fs.stat(savedFile);
    expect(onDisk.isFile()).toBe(true);
    expect(served.headers["content-type"]).toMatch(/image\/png/);
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("removes GPS metadata from the downloaded JPEG and rotates its pixels", async () => {
    const source = await fixture("gps-orientation-6.jpg");
    const before = await sharp(source).metadata();
    expect(before).toMatchObject({ width: 24, height: 12, orientation: 6 });
    expect(hasGpsPointer(before.exif)).toBe(true);

    const { body } = await uploadAndDownload(source, "gps-orientation-6.jpg");
    const after = await sharp(body).metadata();
    expect(after).toMatchObject({ format: "jpeg", width: 12, height: 24 });
    expect(after.exif).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    const pixels = await sharp(body).raw().toBuffer();
    const top = (3 * 12 + 5) * 3;
    const bottom = (20 * 12 + 5) * 3;
    expect(pixels[top]!).toBeGreaterThan(200);
    expect(pixels[top + 2]!).toBeLessThan(50);
    expect(pixels[bottom]!).toBeLessThan(50);
    expect(pixels[bottom + 2]!).toBeGreaterThan(200);
  });

  it("strips location from animated WebP downloads while rotating every frame", async () => {
    const source = await fixture("animated-location.webp");
    expect(hasGpsPointer((await sharp(source).metadata()).exif)).toBe(true);
    const { body } = await uploadAndDownload(source, "animated-location.webp");
    const output = await sharp(body, { animated: true }).metadata();
    expect(output).toMatchObject({
      format: "webp",
      width: 12,
      pageHeight: 24,
      pages: 2,
      delay: [100, 200],
    });
    expect(output.exif).toBeUndefined();
  });

  it("keeps APNG frames while removing the source EXIF and text metadata", async () => {
    const source = await fixture("animated-location.png");
    const { body } = await uploadAndDownload(source, "animated-location.png");
    const before = await sharp(source).metadata();
    const output = await sharp(body).metadata();
    expect(hasGpsPointer(before.exif)).toBe(true);
    expect(output.orientation).toBe(6);
    expect(hasGpsPointer(output.exif)).toBe(false);
    expect(body.includes(Buffer.from("synthetic test location"))).toBe(false);
    expect(body.toString("latin1").match(/fcTL/g)).toHaveLength(2);
  });

  it("rejects a truncated image before it can be stored", async () => {
    const res = await request(app).post("/api/uploads").set(auth).attach("file", jpg, "broken.jpg");
    expect(res.status).toBe(400);
    expect(res.body).not.toHaveProperty("url");
  });

  it("cannot read files outside the upload folder", async () => {
    const res = await request(app).get("/uploads/..%2f..%2fpackage.json");
    expect(res.status).not.toBe(200);
  });
});

describe("shared schemas for images", () => {
  it("accepts only our own upload paths", () => {
    const good = `/uploads/${"a".repeat(32)}.png`;
    expect(uploadUrlSchema.safeParse(good).success).toBe(true);
    expect(uploadUrlSchema.safeParse("https://evil.example/x.png").success).toBe(false);
    expect(uploadUrlSchema.safeParse("/uploads/../secret.png").success).toBe(false);
    expect(uploadUrlSchema.safeParse(`/uploads/${"a".repeat(32)}.svg`).success).toBe(false);
  });

  it("allows an image-only post but rejects an empty one", () => {
    const imageUrl = `/uploads/${"b".repeat(32)}.jpg`;
    expect(createPostSchema.safeParse({ content: "", imageUrl }).success).toBe(true);
    expect(createPostSchema.safeParse({ content: "hi" }).success).toBe(true);
    expect(createPostSchema.safeParse({ content: "   " }).success).toBe(false);
  });

  it("lets a profile update send only an avatar, or null to remove it", () => {
    const avatarUrl = `/uploads/${"c".repeat(32)}.webp`;
    expect(updateProfileSchema.safeParse({ avatarUrl }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ avatarUrl: null }).success).toBe(true);
    expect(updateProfileSchema.safeParse({}).success).toBe(true);
  });
});
