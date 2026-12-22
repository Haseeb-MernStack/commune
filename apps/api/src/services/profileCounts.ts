import type { Types } from "mongoose";
import { User } from "../models/User.js";

export type CountField = "followerCount" | "followingCount" | "postCount";

type Id = string | Types.ObjectId;

/** The update that adds `delta` to a counter and never lets it drop below zero. */
export function adjustment(field: CountField, delta: number) {
  return [{ $set: { [field]: { $max: [0, { $add: [{ $ifNull: [`$${field}`, 0] }, delta] }] } } }];
}

/**
 * Moves one of the counters kept on the user (followers, following, posts) by `delta`. Called
 * next to the write that changes what is counted, so the profile can read a field instead of
 * counting rows on every view. Never goes below zero, even if a counter was off.
 */
export async function bumpCount(userId: Id, field: CountField, delta: number): Promise<void> {
  if (delta === 0) return;
  await User.updateOne({ _id: userId }, adjustment(field, delta), { updatePipeline: true });
}

/** The same change for many users at once. */
export async function bumpCounts(userIds: Id[], field: CountField, delta: number): Promise<void> {
  if (userIds.length === 0 || delta === 0) return;
  await User.updateMany({ _id: { $in: userIds } }, adjustment(field, delta), {
    updatePipeline: true,
  });
}
