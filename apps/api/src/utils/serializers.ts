import type { Types } from "mongoose";
import { isPlusActive } from "./plan.js";
import type {
  CommentDTO,
  CommunityDTO,
  NotificationDTO,
  NotificationType,
  PostDTO,
  ProfileDTO,
  PublicUser,
  ReportDTO,
  ReportReason,
  ReportStatus,
  BlockKind,
} from "@commune/shared";

/** A username as shown to people: always lowercase, even for an account saved before the rule. */
export const handle = (username: string) => username.toLowerCase();

interface UserLike {
  _id: Types.ObjectId;
  username: string;
  bio?: string | null;
  avatarUrl?: string | null;
  role?: string | null;
  banned?: boolean | null;
  emailVerified?: boolean | null;
  plusUntil?: Date | null;
  hideConnections?: boolean | null;
  createdAt: Date;
}

interface PopulatedAuthor {
  _id: Types.ObjectId;
  username: string;
  avatarUrl?: string | null;
  plusUntil?: Date | null;
}

export interface PopulatedPost {
  _id: Types.ObjectId;
  content: string;
  imageUrl?: string | null;
  imageWidth?: number | null;
  imageHeight?: number | null;
  priceCents?: number | null;
  premiumContent?: string | null;
  community?: { slug: string; name: string } | null;
  author: PopulatedAuthor;
  likeCount: number;
  commentCount: number;
  editedAt?: Date | null;
  createdAt: Date;
}

export interface PopulatedComment {
  _id: Types.ObjectId;
  post: Types.ObjectId;
  content: string;
  author: PopulatedAuthor;
  createdAt: Date;
}

export interface PopulatedNotification {
  _id: Types.ObjectId;
  type: NotificationType;
  actor: { _id: Types.ObjectId; username: string };
  post: Types.ObjectId | null;
  read: boolean;
  createdAt: Date;
}

export interface PopulatedReport {
  _id: Types.ObjectId;
  reason: ReportReason;
  details?: string | null;
  status: ReportStatus;
  reporter: { _id: Types.ObjectId; username: string };
  post: {
    _id: Types.ObjectId;
    content: string;
    imageUrl?: string | null;
    author: PopulatedAuthor;
  } | null;
  createdAt: Date;
  resolvedAt?: Date | null;
}

const toAuthor = (a: PopulatedAuthor) => ({
  id: a._id.toString(),
  username: handle(a.username),
  avatarUrl: a.avatarUrl ?? null,
  plus: isPlusActive(a.plusUntil),
});

export interface PublicUserOptions {
    /** Include emailVerified. Only for the signed-in person's own account. */
    includeEmailVerified?: boolean;
}

export function toPublicUser(u: UserLike, options: PublicUserOptions = {}): PublicUser {
  return {
    id: u._id.toString(),
    username: handle(u.username),
    bio: u.bio ?? "",
    avatarUrl: u.avatarUrl ?? null,
    role: u.role === "admin" ? "admin" : "user",
    plus: isPlusActive(u.plusUntil),
    ...(options.includeEmailVerified
              ? { emailVerified: Boolean(u.emailVerified) }
              : {}),
    createdAt: u.createdAt.toISOString(),
  };
}

export interface ProfileDTOOptions extends PublicUserOptions {
    /** Include banned. Only for admin requests. */
    includeBanned?: boolean;
}

export function toProfileDTO(
  u: UserLike,
  counts: { followerCount: number; followingCount: number; postCount: number },
  followedByMe: boolean,
  connectionsHidden = false,
  blockKind: BlockKind | null = null,
  options: ProfileDTOOptions = {},
): ProfileDTO {
  return {
    ...toPublicUser(u, options),
    ...counts,
    followedByMe,
    ...(options.includeBanned ? { banned: Boolean(u.banned) } : {}),
    connectionsHidden,
    blockKind,
  };
}

/**
 * `unlocked` must be true for the author and for buyers. This is the single place that decides
 * whether premium content leaves the server, so it never defaults to true.
 */
export function toPostDTO(
  p: PopulatedPost,
  likedByMe: boolean,
  unlocked: boolean,
  bookmarkedByMe = false,
  pinned = false,
): PostDTO {
  const paid = p.priceCents != null;
  const locked = paid && !unlocked;
  return {
    id: p._id.toString(),
    content: p.content,
    imageUrl: p.imageUrl ?? null,
    imageWidth: p.imageUrl ? (p.imageWidth ?? null) : null,
    imageHeight: p.imageUrl ? (p.imageHeight ?? null) : null,
    author: toAuthor(p.author),
    likeCount: p.likeCount,
    commentCount: p.commentCount,
    likedByMe,
    bookmarkedByMe,
    community: p.community ? { slug: p.community.slug, name: p.community.name } : null,
    priceCents: p.priceCents ?? null,
    locked,
    premiumContent: paid && !locked ? (p.premiumContent ?? "") : null,
    createdAt: p.createdAt.toISOString(),
    editedAt: p.editedAt ? p.editedAt.toISOString() : null,
    ...(pinned ? { pinned: true } : {}),
  };
}

export function toCommentDTO(c: PopulatedComment): CommentDTO {
  return {
    id: c._id.toString(),
    postId: c.post.toString(),
    content: c.content,
    author: toAuthor(c.author),
    createdAt: c.createdAt.toISOString(),
  };
}

export function toNotificationDTO(n: PopulatedNotification): NotificationDTO {
  return {
    id: n._id.toString(),
    type: n.type,
    actor: { id: n.actor._id.toString(), username: handle(n.actor.username) },
    postId: n.post ? n.post.toString() : null,
    read: n.read,
    createdAt: n.createdAt.toISOString(),
  };
}

export function toReportDTO(r: PopulatedReport): ReportDTO {
  return {
    id: r._id.toString(),
    reason: r.reason,
    details: r.details ?? "",
    status: r.status,
    reporter: { id: r.reporter._id.toString(), username: handle(r.reporter.username) },
    post: r.post
      ? {
          id: r.post._id.toString(),
          content: r.post.content,
          imageUrl: r.post.imageUrl ?? null,
          author: toAuthor(r.post.author),
        }
      : null,
    createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
  };
}

export interface CommunityLike {
  _id: Types.ObjectId;
  slug: string;
  name: string;
  description?: string | null;
  memberCount: number;
  createdAt: Date;
}

export function toCommunityDTO(c: CommunityLike, myRole: "owner" | "member" | null): CommunityDTO {
  return {
    id: c._id.toString(),
    slug: c.slug,
    name: c.name,
    description: c.description ?? "",
    memberCount: c.memberCount,
    joinedByMe: myRole !== null,
    myRole,
    createdAt: c.createdAt.toISOString(),
  };
}
