import type { Request, Response } from "express";
import mongoose from "mongoose";
import { communitySlugSchema } from "@commune/shared";
import type { CommunityDTO, CommunityMemberDTO } from "@commune/shared";
import { Community } from "../models/Community.js";
import { User } from "../models/User.js";
import { isPlusActive } from "../utils/plan.js";
import { Membership } from "../models/Membership.js";
import { Follow } from "../models/Follow.js";
import { badRequest, conflict, forbidden, notFound } from "../utils/errors.js";
import { escapeRegex } from "../utils/regex.js";
import { toCommunityDTO } from "../utils/serializers.js";
import { sendPostPage } from "./postController.js";
import { blockedByMeIds, hiddenAuthorIds } from "../services/blockService.js";

const MAX_COMMUNITIES_FREE = 5;
const MAX_COMMUNITIES_PLUS = 20;
const LIST_LIMIT = 30;

async function findBySlug(raw: string | undefined) {
  const parsed = communitySlugSchema.safeParse(raw);
  if (!parsed.success) throw notFound("Community not found");
  const community = await Community.findOne({ slug: parsed.data }).lean();
  if (!community) throw notFound("Community not found");
  return community;
}

const isDuplicate = (err: unknown) => (err as { code?: number }).code === 11000;

export async function create(req: Request, res: Response) {
  const { slug, name, description } = req.body as {
    slug: string;
    name: string;
    description: string;
  };

  // A cap keeps one account from claiming every good name.
  const [owned, owner] = await Promise.all([
    Community.countDocuments({ creator: req.userId }),
    User.findById(req.userId).select("plusUntil").lean(),
  ]);
  const cap = isPlusActive(owner?.plusUntil) ? MAX_COMMUNITIES_PLUS : MAX_COMMUNITIES_FREE;
  if (owned >= cap) {
    throw forbidden(
      cap === MAX_COMMUNITIES_FREE
        ? `You can create up to ${cap} communities. Commune Plus raises this to ${MAX_COMMUNITIES_PLUS}.`
        : `You can create up to ${cap} communities`,
    );
  }

  let community;
  try {
    community = await Community.create({
      slug,
      name,
      description,
      creator: req.userId,
      memberCount: 1,
    });
  } catch (err) {
    if (isDuplicate(err)) throw conflict("That community address is already taken");
    throw err;
  }
  await Membership.create({ user: req.userId, community: community._id, role: "owner" });
  res.status(201).json(toCommunityDTO(community, "owner"));
}

/** Most popular communities, optionally filtered by text, or only the ones I belong to. */
export async function list(req: Request, res: Response) {
  const { q, mine } = (res.locals as { query: { q?: string; mine?: "1" } }).query;

  const memberships = await Membership.find({ user: req.userId }).select("community role").lean();
  const roles = new Map(memberships.map((m) => [m.community.toString(), m.role]));

  const filter: Record<string, unknown> = {};
  if (mine) filter._id = { $in: memberships.map((m) => m.community) };
  if (q) {
    const pattern = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ slug: pattern }, { name: pattern }];
  }

  const rows = await Community.find(filter)
    .sort({ memberCount: -1, _id: -1 })
    .limit(LIST_LIMIT)
    .lean();
  const items: CommunityDTO[] = rows.map((c) =>
    toCommunityDTO(c, (roles.get(c._id.toString()) as "owner" | "member" | undefined) ?? null),
  );
  res.json(items);
}

export async function get(req: Request, res: Response) {
  const community = await findBySlug(req.params.slug);
  const membership = await Membership.findOne({ user: req.userId, community: community._id })
    .select("role")
    .lean();
  res.json(toCommunityDTO(community, membership?.role ?? null));
}

export async function join(req: Request, res: Response) {
  const community = await findBySlug(req.params.slug);
  try {
    await Membership.create({ user: req.userId, community: community._id, role: "member" });
    await Community.updateOne({ _id: community._id }, { $inc: { memberCount: 1 } });
  } catch (err) {
    // Already a member (a double click): treat as success.
    if (!isDuplicate(err)) throw err;
  }
  res.status(204).end();
}

export async function leave(req: Request, res: Response) {
  const community = await findBySlug(req.params.slug);
  const existing = await Membership.findOne({ user: req.userId, community: community._id })
    .select("role")
    .lean();
  if (existing?.role === "owner") throw badRequest("Owners can't leave their own community");
  const removed = await Membership.findOneAndDelete({ user: req.userId, community: community._id });
  if (removed) await Community.updateOne({ _id: community._id }, { $inc: { memberCount: -1 } });
  res.status(204).end();
}

export async function posts(req: Request, res: Response) {
  const community = await findBySlug(req.params.slug);
  await sendPostPage(req, res, { community: community._id });

  const hidden = await hiddenAuthorIds(req.userId!);
  await sendPostPage(req, res, {
    community: community._id,
    ...(hidden.length > 0 ? { author: { $nin: hidden } } : {}),
  });
}

/** A user row read for the members list, with the fields the list shows. */
type MemberUser = {
  _id: mongoose.Types.ObjectId;
  username: string;
  bio?: string | null;
  avatarUrl?: string | null;
  plusUntil?: Date | null;
};

/**
 * The members of a community, owner first, then newest first. Paged by the
 * membership record's id. The cursor names the first membership not shown yet,
 * so the next page reads `_id: { $lte: cursor }`. Banned accounts and people the
 * viewer blocked are left out, and the owner is pinned to the first page only.
 */
export async function members(req: Request, res: Response) {
  const { cursor, limit } = res.locals.query as { cursor?: string; limit: number };
  if (cursor !== undefined && !mongoose.isValidObjectId(cursor)) throw badRequest("Invalid cursor");
  const community = await findBySlug(req.params.slug);
  const viewerId = req.userId!;
  const firstPage = cursor === undefined;

  const ownerId = community.creator.toString();
  const blockedIds = new Set((await blockedByMeIds(viewerId)).map((id) => id.toString()));

  // The owner is pinned to the first page, so their membership is read apart and the
  // page holds one fewer ordinary member. A missing, banned or blocked owner is skipped.
  const ownerMembership = firstPage
    ? await Membership.findOne({ community: community._id, user: community.creator })
        .select("role")
        .lean()
    : null;
  const owner =
    ownerMembership?.role === "owner" && !blockedIds.has(ownerId)
      ? await User.findOne({ _id: community.creator, banned: { $ne: true } })
          .select("username bio avatarUrl plusUntil")
          .lean()
      : null;
  const pageSize = limit - (owner ? 1 : 0);

  const rows = await Membership.find({
    community: community._id,
    user: { $ne: community.creator },
    ...(cursor ? { _id: { $lte: new mongoose.Types.ObjectId(cursor) } } : {}),
  })
    .sort({ _id: -1 })
    .limit(pageSize + 1)
    .select("user")
    .lean<{ _id: mongoose.Types.ObjectId; user: mongoose.Types.ObjectId }[]>();
  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const ids = page.map((r) => r.user).filter((id) => !blockedIds.has(id.toString()));

  const [users, iFollow, followMe] = await Promise.all([
    User.find({ _id: { $in: ids }, banned: { $ne: true } })
      .select("username bio avatarUrl plusUntil")
      .lean(),
    Follow.find({ follower: viewerId, following: { $in: ids } })
      .select("following")
      .lean(),
    Follow.find({ follower: { $in: ids }, following: viewerId })
      .select("follower")
      .lean(),
  ]);
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  const followedByMe = new Set(iFollow.map((f) => f.following.toString()));
  const followsYou = new Set(followMe.map((f) => f.follower.toString()));
  const toItem = (u: MemberUser, role: "owner" | "member"): CommunityMemberDTO => ({
    id: u._id.toString(),
    username: u.username,
    bio: u.bio ?? "",
    avatarUrl: u.avatarUrl ?? null,
    plus: isPlusActive(u.plusUntil),
    followedByMe: followedByMe.has(u._id.toString()),
    followsYou: followsYou.has(u._id.toString()),
    role,
  });
  const items: CommunityMemberDTO[] = [];
  if (owner) items.push(toItem(owner, "owner"));
  for (const id of ids) {
    const u = byId.get(id.toString());
    if (u) items.push(toItem(u, "member"));
  }
  res.json({ items, nextCursor: hasMore ? rows[pageSize]!._id.toString() : null });
}
