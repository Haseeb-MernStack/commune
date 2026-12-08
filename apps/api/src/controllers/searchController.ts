import type { Request, Response } from "express";
import mongoose from "mongoose";
import type { Page, PostDTO, UserSummaryDTO } from "@commune/shared";
import { SEARCH_PAGE_SIZE } from "@commune/shared";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { isPlusActive } from "../utils/plan.js";
import { escapeRegex } from "../utils/regex.js";
import {
  SEARCH_MAX_PAGES,
  decodePostCursor,
  decodeUserCursor,
  encodeCursor,
} from "../utils/searchCursor.js";
import type { PopulatedPost } from "../utils/serializers.js";
import { presentPosts } from "./postController.js";
import { hiddenAuthorIds } from "../services/blockService.js";

interface SearchQuery {
  q: string;
  cursor?: string;
}

const readQuery = (res: Response) => (res.locals as { query: SearchQuery }).query;

/** People whose username starts with the text (case-insensitive). Suspended accounts are hidden. */
export async function users(req: Request, res: Response) {
  const { q, cursor } = readQuery(res);
  const after = cursor ? decodeUserCursor(cursor) : null;
  const hidden = await hiddenAuthorIds(req.userId!);
  const rows = await User.find({
    username: {
      $regex: `^${escapeRegex(q)}`,
      $options: "i",
      // A cursor, not skip: each page starts after the last name of the previous one.
      ...(after ? { $gt: after.username } : {}),
    },
    banned: { $ne: true },
    ...(hidden.length > 0 ? { _id: { $nin: hidden } } : {}),
  })
    .sort({ username: 1 })
    .limit(SEARCH_PAGE_SIZE + 1)
    .select("username bio avatarUrl plusUntil")
    .lean();

  const depth = (after?.depth ?? 0) + 1;
  const hasMore = rows.length > SEARCH_PAGE_SIZE && depth < SEARCH_MAX_PAGES;
  const items = rows.slice(0, SEARCH_PAGE_SIZE);
  const last = items[items.length - 1];
  const body: Page<UserSummaryDTO> = {
    items: items.map((u) => ({
      id: u._id.toString(),
      username: u.username,
      bio: u.bio ?? "",
      avatarUrl: u.avatarUrl ?? null,
      plus: isPlusActive(u.plusUntil),
    })),
    nextCursor: hasMore && last ? encodeCursor({ username: last.username, depth }) : null,
  };
  res.json(body);
}

/**
 * Posts matching the words, best match first. Only free text is searched, never paid content.
 * Paged with a cursor (text score, then id) instead of skip: a text score cannot be filtered in
 * a find, so this is a small aggregation. Pages never overlap or miss results when posts arrive.
 */
export async function posts(req: Request, res: Response) {
  const { q, cursor } = readQuery(res);
  const after = cursor ? decodePostCursor(cursor) : null;
  const hidden = await hiddenAuthorIds(req.userId!);
  const rows = (await Post.aggregate([
    {
      $match: { $text: { $search: q }, ...(hidden.length > 0 ? { author: { $nin: hidden } } : {}) },
    },
    { $addFields: { score: { $meta: "textScore" } } },
    ...(after
      ? [
          {
            $match: {
              $or: [
                { score: { $lt: after.score } },
                { score: after.score, _id: { $lt: new mongoose.Types.ObjectId(after.id) } },
              ],
            },
          },
        ]
      : []),
    { $sort: { score: -1, _id: -1 } },
    { $limit: SEARCH_PAGE_SIZE + 1 },
    // The paid text is never searched, and only loaded afterwards for posts the viewer may read.
    { $project: { premiumContent: 0 } },
  ])) as (PopulatedPost & { score: number })[];
  await Post.populate(rows, [
    { path: "author", select: "username avatarUrl plusUntil" },
    { path: "community", select: "slug name" },
  ]);

  const depth = (after?.depth ?? 0) + 1;
  const hasMore = rows.length > SEARCH_PAGE_SIZE && depth < SEARCH_MAX_PAGES;
  const items = rows.slice(0, SEARCH_PAGE_SIZE);
  const last = items[items.length - 1];
  const body: Page<PostDTO> = {
    items: await presentPosts(req.userId!, items),
    nextCursor:
      hasMore && last ? encodeCursor({ score: last.score, id: last._id.toString(), depth }) : null,
  };
  res.json(body);
}
