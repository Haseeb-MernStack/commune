import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Community } from "../models/Community.js";
import { Membership } from "../models/Membership.js";
import { Post } from "../models/Post.js";
import { Purchase } from "../models/Purchase.js";
import { User } from "../models/User.js";
import { settleOwnedCommunities } from "../services/communityOwnership.js";
import { removePosts } from "../services/moderationService.js";

vi.mock("../services/moderationService.js", () => ({ removePosts: vi.fn() }));

const oid = () => new mongoose.Types.ObjectId();
const OWNER = oid();
const COMMUNITY = oid();

function chain(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "sort", "limit", "lean"]) q[m] = () => q;
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return q as never;
}

/** First Membership.find is the owner's own rows, the second is the other members. */
function members(owned: unknown[], others: unknown[]) {
  return vi
    .spyOn(Membership, "find")
    .mockReturnValueOnce(chain(owned))
    .mockReturnValueOnce(chain(others));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(removePosts).mockClear();
});

describe("settleOwnedCommunities", () => {
  it("makes the oldest remaining member the owner", async () => {
    const first = oid();
    const second = oid();
    members([{ community: COMMUNITY }], [{ user: first }, { user: second }]);
    vi.spyOn(User, "find").mockReturnValue(chain([{ _id: first }, { _id: second }]));
    const community = vi.spyOn(Community, "updateOne").mockResolvedValue({} as never);
    const membership = vi.spyOn(Membership, "updateOne").mockResolvedValue({} as never);
    const del = vi.spyOn(Community, "deleteOne").mockResolvedValue({} as never);

    await settleOwnedCommunities(OWNER);

    expect(community).toHaveBeenCalledWith({ _id: COMMUNITY }, { $set: { creator: first } });
    expect(membership).toHaveBeenCalledWith(
      { community: COMMUNITY, user: first },
      { $set: { role: "owner" } },
    );
    expect(del).not.toHaveBeenCalled();
  });

  it("skips a suspended member", async () => {
    const banned = oid();
    const next = oid();
    members([{ community: COMMUNITY }], [{ user: banned }, { user: next }]);
    vi.spyOn(User, "find").mockReturnValue(chain([{ _id: next }]));
    const community = vi.spyOn(Community, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(Membership, "updateOne").mockResolvedValue({} as never);

    await settleOwnedCommunities(OWNER);

    expect(community).toHaveBeenCalledWith({ _id: COMMUNITY }, { $set: { creator: next } });
  });

  it("deletes a community nobody else is in, with its posts", async () => {
    members([{ community: COMMUNITY }], []);
    const postA = oid();
    const postB = oid();
    vi.spyOn(Post, "find").mockReturnValue(chain([{ _id: postA }, { _id: postB }]));
    vi.spyOn(Purchase, "distinct").mockResolvedValue([postB] as never);
    const detach = vi.spyOn(Post, "updateMany").mockResolvedValue({} as never);
    const remove = vi.mocked(removePosts);
    const rows = vi.spyOn(Membership, "deleteMany").mockResolvedValue({} as never);
    const del = vi.spyOn(Community, "deleteOne").mockResolvedValue({} as never);

    await settleOwnedCommunities(OWNER);

    expect(remove).toHaveBeenCalledWith([postA]); // the paid post is not removed
    expect(detach).toHaveBeenCalledWith({ _id: { $in: [postB] } }, { $set: { community: null } });
    expect(rows).toHaveBeenCalledWith({ community: COMMUNITY });
    expect(del).toHaveBeenCalledWith({ _id: COMMUNITY });
  });

  it("does nothing for an account that owns no community", async () => {
    const find = members([], []);
    const del = vi.spyOn(Community, "deleteOne").mockResolvedValue({} as never);
    await settleOwnedCommunities(OWNER);
    expect(find).toHaveBeenCalledTimes(1);
    expect(del).not.toHaveBeenCalled();
  });
});
