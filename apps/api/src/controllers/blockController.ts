import type { Request, Response } from "express";
import type { BlockedUserDTO, BlockKind, SetBlockInput } from "@commune/shared";
import { Block } from "../models/Block.js";
import type { Types } from "mongoose";
import { bumpCount } from "../services/profileCounts.js";
import { Follow } from "../models/Follow.js";
import { badRequest } from "../utils/errors.js";
import { handle } from "../utils/serializers.js";
import { forgetSuggestions } from "../services/suggestions.js";
import { invalidateBlocks } from "../services/blockService.js";
import { findByUsername } from "./userController.js";

/** Removes one follow, if there is one, and keeps both people's counters right. */
async function endFollow(follower: string | Types.ObjectId, following: string | Types.ObjectId) {
  const { deletedCount } = await Follow.deleteMany({ follower, following });
  if (!deletedCount) return;
  await Promise.all([
    bumpCount(following, "followerCount", -1),
    bumpCount(follower, "followingCount", -1),
  ]);
}

/** PUT /users/:username/block  { kind: "mute" | "block" } */
export async function set(req: Request, res: Response) {
  const target = await findByUsername(req.params.username);
  const me = req.userId!;
  if (target._id.toString() === me) throw badRequest("You can't mute or block yourself");
  const { kind } = req.body as SetBlockInput;

  await Block.updateOne({ blocker: me, blocked: target._id }, { $set: { kind } }, { upsert: true });
  if (kind === "block") {
    // Blocking ends any following, in both directions.
    await endFollow(me, target._id);
    await endFollow(target._id, me);
  }
  await invalidateBlocks(me, req);
  await forgetSuggestions(me);
  res.status(204).end();
}

/** DELETE /users/:username/block: unmute or unblock. */
export async function remove(req: Request, res: Response) {
  const target = await findByUsername(req.params.username);
  await Block.deleteOne({ blocker: req.userId, blocked: target._id });
  await invalidateBlocks(req.userId!, req);
  await forgetSuggestions(req.userId!);
  res.status(204).end();
}

/** GET /users/me/blocks: everyone I have muted or blocked, newest first. */
export async function list(req: Request, res: Response) {
  const rows = (await Block.find({ blocker: req.userId })
    .sort({ _id: -1 })
    .limit(200)
    .populate("blocked", "username avatarUrl")
    .lean()) as unknown as Array<{
    kind: BlockKind;
    createdAt: Date;
    blocked: { _id: { toString(): string }; username: string; avatarUrl?: string | null } | null;
  }>;
  const body: BlockedUserDTO[] = rows.flatMap((r) =>
    r.blocked
      ? [
          {
            id: r.blocked._id.toString(),
            username: handle(r.blocked.username),
            avatarUrl: r.blocked.avatarUrl ?? null,
            kind: r.kind,
            createdAt: r.createdAt.toISOString(),
          },
        ]
      : [],
  );
  res.json(body);
}
