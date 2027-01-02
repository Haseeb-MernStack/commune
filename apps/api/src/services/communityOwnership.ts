import type { Types } from "mongoose";
import { Community } from "../models/Community.js";
import { Membership } from "../models/Membership.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { User } from "../models/User.js";
import { removePosts } from "./moderationService.js";

type Id = Types.ObjectId | string;
type Row = { _id: Id; user?: Id; community?: Id };

/** How many of the oldest members are looked at when choosing the next owner. */
const CANDIDATES = 25;

/**
 * Called while an account is being deleted, before its memberships are removed. For every
 * community the account owns:
 *
 * - if someone else is a member, the oldest member who is not suspended becomes the owner (the
 *   oldest member at all, if every one of the first few is suspended);
 * - if nobody else is a member, the community is deleted together with its posts. Posts that
 *   other people paid for are kept, without a community, so buyers keep what they bought.
 *
 * Member counts are corrected by the caller, which removes the account's own memberships.
 */
export async function settleOwnedCommunities(userId: Id): Promise<void> {
  const owned = (await Membership.find({ user: userId, role: "owner" })
    .select("community")
    .lean()) as unknown as Row[];

  for (const { community } of owned) {
    const others = (await Membership.find({ community, user: { $ne: userId } })
      .sort({ createdAt: 1, _id: 1 })
      .limit(CANDIDATES)
      .select("user")
      .lean()) as unknown as Row[];

    if (others.length === 0) {
      await deleteCommunity(community as Id);
      continue;
    }

    const active = (await User.find({
      _id: { $in: others.map((m) => m.user) },
      banned: { $ne: true },
    })
      .select("_id")
      .lean()) as unknown as Row[];
    const activeIds = new Set(active.map((u) => String(u._id)));
    const next = others.find((m) => activeIds.has(String(m.user))) ?? others[0]!;

    await Community.updateOne({ _id: community }, { $set: { creator: next.user } });
    await Membership.updateOne({ community, user: next.user }, { $set: { role: "owner" } });
  }
}

async function deleteCommunity(communityId: Id): Promise<void> {
  const posts = (await Post.find({ community: communityId })
    .select("_id")
    .lean()) as unknown as Row[];
  const ids = posts.map((p) => p._id);
  const bought = new Set(
    (ids.length > 0 ? await Purchase.distinct("post", { post: { $in: ids } }) : []).map(String),
  );
  const keep = ids.filter((id) => bought.has(String(id)));
  if (keep.length > 0) {
    await Post.updateMany({ _id: { $in: keep } }, { $set: { community: null } });
  }
  await removePosts(ids.filter((id) => !bought.has(String(id))));
  await Membership.deleteMany({ community: communityId });
  await Community.deleteOne({ _id: communityId });
}
