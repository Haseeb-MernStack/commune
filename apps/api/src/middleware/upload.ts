import type { RequestHandler } from "express";
import multer from "multer";
import { MAX_IMAGE_BYTES } from "@commune/shared";
import { badRequest } from "../utils/errors.js";

// Files are held in memory (max 4 MB) so their real type can be checked before anything
// is written to disk.
const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
}).single("file");

/**
 * Parses one multipart "file" field into req.file. The file is only read into memory, so every
 * error here comes from the request (too large, cut off or not a valid form) and is a 400.
 */
export const parseImageUpload: RequestHandler = (req, res, next) => {
  parser(req, res, (err: unknown) => {
    if (!err) return next();
    const tooLarge = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
    next(badRequest(tooLarge ? "Image must be 4 MB or smaller" : "Invalid upload"));
  });
};
