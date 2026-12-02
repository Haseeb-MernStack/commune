import type { Request, Response } from "express";
import { Post } from "../models/Post.js";
import { Report } from "../models/Report.js";
import { badRequest, conflict, notFound } from "../utils/errors.js";
import { idParam } from "../utils/params.js";

/**
 * Reports a post to the moderators. Each person can report a given post once.
 *
 * @route POST /api/posts/:id/report
 * @auth signed in (requireAuth, then requireActive)
 * @throws 400 "Invalid id" when `:id` is not a valid post id
 * @throws 400 when the body fails `createReportSchema` (`reason` must be one of the report reasons)
 * @throws 400 "You can't report your own post"
 * @throws 401 when the access token is missing or invalid, or the account no longer exists
 * @throws 403 when the account is suspended, or its email is unverified and verification is required
 * @throws 404 "Post not found"
 * @throws 409 "You already reported this post"
 * @throws 429 when the report rate limit is reached (10 reports per 15 minutes)
 */
export async function createReport(req: Request, res: Response) {
  const id = idParam(req, "id");
  const post = await Post.findById(id).select("author").lean();
  if (!post) throw notFound("Post not found");
  if (post.author.toString() === req.userId) throw badRequest("You can't report your own post");

  try {
    await Report.create({
      reporter: req.userId,
      post: id,
      reason: req.body.reason,
      details: req.body.details ?? "",
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      throw conflict("You already reported this post");
    }
    throw err;
  }
  res.status(201).json({ ok: true });
}
