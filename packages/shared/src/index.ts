import { z } from "zod";
export * from "./links.js";

/**
 * Usernames are always lowercase (like @sam_dev, never @Sam_Dev). Capital letters that people type
 * are lowered instead of rejected, so "Sam_Dev" becomes "sam_dev" rather than an error.
 */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(24)
  .regex(/^[a-z0-9_]+$/, "Lowercase letters, numbers and underscores only");

/**
 * Names nobody can register: "me" is a route ("/users/me" is matched before "/users/:username"),
 * and the others could pass for the site itself. One list for the API and the web app.
 */
export const RESERVED_USERNAMES: readonly string[] = [
  "me",
  "admin",
  "administrator",
  "api",
  "support",
  "help",
  "moderator",
  "root",
  "system",
  "staff",
  "security",
  "commune",
];

export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.includes(username.trim().toLowerCase());
}

/**
 * A username someone picks for a new account. Lookups keep using `usernameSchema`, so an account
 * that already has one of these names can still be found.
 */
export const newUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((name) => !isReservedUsername(name), "This username is reserved, please pick another one")
  .pipe(usernameSchema);

export const registerSchema = z.object({
  username: newUsernameSchema,
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

const passwordField = z.string().min(8).max(128);
// Reset and verification tokens are 48 random bytes, hex encoded.
const tokenField = z.string().regex(/^[a-f0-9]{96}$/, "This link is invalid");

/** The ID token ("credential") that Google Identity Services hands to the browser. */
export const googleLoginSchema = z.object({
  credential: z.string().min(100).max(4096),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const resetPasswordSchema = z.object({
  token: tokenField,
  password: passwordField,
});

/** Changing the password while signed in. The rules for the new one are those of sign-up. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordField,
  })
  // Compared the way they are hashed: two ways to type the same characters are one password.
  .refine((v) => v.newPassword.normalize("NFKC") !== v.currentPassword.normalize("NFKC"), {
    message: "Choose a password that is different from your current one",
    path: ["newPassword"],
  });

export const verifyEmailSchema = z.object({
  token: tokenField,
});

/** Path of a file stored by the upload endpoint, e.g. /uploads/3f2a...c9.png */
export const uploadUrlSchema = z
  .string()
  .regex(/^\/uploads\/[a-f0-9]{32}\.(png|jpg|gif|webp)$/, "Invalid image reference");

/** Largest image the API accepts. Stays under the 4.5 MB request limit of Vercel functions. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Largest photo a person may pick; the app shrinks it before uploading. */
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export const communitySlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,24}$/, "3 to 24 letters, numbers or underscores");

export const createCommunitySchema = z.object({
  slug: communitySlugSchema,
  name: z.string().trim().min(3, "Name needs at least 3 characters").max(40),
  description: z.string().trim().max(280).default(""),
});

export const communityListSchema = z.object({
  q: z.string().trim().max(30).optional(),
  mine: z.enum(["1"]).optional(),
});

/** Paid-post prices are in US cents: $1.00 to $500.00. */
export const MIN_PRICE_CENTS = 100;
export const MAX_PRICE_CENTS = 50000;
export const MAX_PREMIUM_LENGTH = 5000;
export const BIO_MAX_LENGTH = 160;

/** Free accounts can write 500 characters per post; Commune Plus members 2000. */
export const FREE_POST_LENGTH = 500;
export const PLUS_POST_LENGTH = 2000;

/** Pixel size of an attached image, measured in the browser so feeds can reserve its space. */
export const imageDimensionSchema = z.number().int().min(1).max(20000);

/** The main colour of an image as "#rrggbb", measured in the browser and shown while it loads. */
export const imageColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #a1b2c3")
  .transform((v) => v.toLowerCase());

/** Most characters an image description may have. */
export const IMAGE_ALT_LENGTH = 300;

/** What an image shows, for screen readers. Trimmed; blank means no description (null). */
export const imageAltSchema = z
  .string()
  .trim()
  .max(IMAGE_ALT_LENGTH, `Keep the image description under ${IMAGE_ALT_LENGTH} characters`)
  .transform((v) => (v === "" ? null : v));

export const createPostSchema = z
  .object({
    // For a paid post this is the free teaser everyone can see. The 500 limit for free
    // accounts is enforced on the server, because it depends on the account's plan.
    content: z.string().trim().max(PLUS_POST_LENGTH),
    imageUrl: uploadUrlSchema.nullish(),
    imageWidth: imageDimensionSchema.nullish(),
    imageHeight: imageDimensionSchema.nullish(),
    imageColor: imageColorSchema.nullish(),
    imageAlt: imageAltSchema.nullish(),
    // Setting a price makes the post paid: premiumContent is shown only after purchase.
    // Slug of a community the author belongs to; the post then appears in that community.
    community: communitySlugSchema.nullish(),
    priceCents: z.number().int().min(MIN_PRICE_CENTS).max(MAX_PRICE_CENTS).nullish(),
    premiumContent: z.string().trim().max(MAX_PREMIUM_LENGTH).nullish(),
  })
  .refine((v) => v.content.length > 0 || Boolean(v.imageUrl), {
    message: "Write something or attach an image",
    path: ["content"],
  })
  .refine((v) => v.priceCents == null || (v.premiumContent?.length ?? 0) > 0, {
    message: "Add the content people will pay to unlock",
    path: ["premiumContent"],
  })
  .refine((v) => v.priceCents != null || !v.premiumContent, {
    message: "Set a price to publish paid content",
    path: ["priceCents"],
  });

/** Search results come in pages of 20, up to 10 pages. */
export const SEARCH_PAGE_SIZE = 20;
/** The shortest search the API accepts; the search box and page explain it. */
export const MIN_SEARCH_LENGTH = 2;
export const searchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(MIN_SEARCH_LENGTH, `Type at least ${MIN_SEARCH_LENGTH} characters`)
    .max(50),
  // Opaque position returned as `nextCursor`; the API checks it and caps the depth.
  cursor: z.string().max(200).optional(),
});

/** How far back post search can be narrowed. The API turns the word into a date, never the client. */
export const SEARCH_SINCE = ["day", "week", "month", "year"] as const;
export type SearchSince = (typeof SEARCH_SINCE)[number];

/** GET /search/posts: the words, plus optional filters. Any other value is a 400. */
export const searchPostsQuerySchema = searchQuerySchema.extend({
  /** Only posts that have an image. */
  hasImage: z.enum(["true", "false"]).optional(),
  /** Only posts by people the signed-in person follows. */
  following: z.enum(["true", "false"]).optional(),
  since: z.enum(SEARCH_SINCE).optional(),
});

export const createCommentSchema = z.object({
  content: z.string().trim().min(1).max(300),
});

export const updateProfileSchema = z.object({
  bio: z.string().trim().max(BIO_MAX_LENGTH).optional(),
  avatarUrl: uploadUrlSchema.nullable().optional(),
});

/** PATCH /users/me/privacy: who can see this person's followers and following lists. */
export const updatePrivacySchema = z.object({
  hideConnections: z.boolean(),
});

export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  feed: z.enum(["all", "following"]).default("all"),
});

/**
 * GET /posts, /users/:username/posts and /communities/:slug/posts: a page of posts, newest first.
 * `cursor` continues older, `after` loads the page of posts just newer than that id (used to load
 * back pages the web app dropped from memory). Only one of the two may be sent.
 */
export const postPageQuerySchema = paginationSchema.extend({
  after: z.string().optional(),
});

/** GET /users/:username/followers and /following: a page of people, newest first. */
export const followListQuerySchema = paginationSchema.omit({ feed: true });

/** GET /posts/:id/comments: a page of comments, oldest first. */
export const commentListQuerySchema = paginationSchema.omit({ feed: true });

// ---- Moderation ----

export const REPORT_REASONS = ["spam", "harassment", "hate", "violence", "other"] as const;
export const REPORT_STATUSES = ["open", "resolved", "dismissed"] as const;

export const createReportSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(300).optional(),
});

export const resolveReportSchema = z.object({
  action: z.enum(["remove_post", "remove_post_and_ban"]),
});

export const banUserSchema = z.object({
  removePosts: z.boolean().default(false),
});

/** Deleting an account: type the username to confirm, and the password if the account has one. */
export const deleteAccountSchema = z.object({
  confirm: z.string().trim().min(1, "Type your username to confirm").max(40),
  password: z.string().max(200).optional(),
});

export const reportQuerySchema = paginationSchema.omit({ feed: true }).extend({
  status: z.enum(REPORT_STATUSES).default("open"),
});

// ---- Blocking and muting ----

export const BLOCK_KINDS = ["mute", "block"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export const setBlockSchema = z.object({ kind: z.enum(BLOCK_KINDS) });
export type SetBlockInput = z.infer<typeof setBlockSchema>;

export interface BlockedUserDTO {
  id: string;
  username: string;
  avatarUrl: string | null;
  kind: BlockKind;
  createdAt: string;
}

// ---- Direct messages, news and contact ----

export const MESSAGE_MAX_LENGTH = 1000;
export const sendMessageSchema = z.object({
  text: z.string().trim().min(1, "Write a message").max(MESSAGE_MAX_LENGTH),
});
export const messagesQuerySchema = z
  .object({
    /**
     * Id of the oldest message already loaded; returns older ones. An ISO timestamp is still
     * accepted from clients that loaded their cursor before ids were used.
     */
    cursor: z.union([z.string().regex(/^[a-f0-9]{24}$/i), z.string().datetime()]).optional(),
    /** Id of the newest message already held; returns newer ones (oldest first, capped at 100). */
    after: z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .refine((v) => !(v.cursor && v.after), {
    message: "Use either cursor or after, not both",
  });

export const NEWS_TOPICS = ["top", "world", "technology", "business", "sport"] as const;
export type NewsTopic = (typeof NEWS_TOPICS)[number];
export const newsQuerySchema = z.object({
  topic: z.enum(NEWS_TOPICS).default("top"),
});

/** Days a contact form message is kept. The database removes it afterwards; the privacy page says so. */
export const CONTACT_MESSAGE_RETENTION_DAYS = 180;

export const contactSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(60),
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(120),
  message: z.string().trim().min(10, "Write at least 10 characters").max(2000),
  /** Honeypot: real people never fill this in. Bots do, and get a silent success. */
  website: z.string().max(200).optional(),
});

export interface MessageDTO {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  other: UserSummaryDTO;
  lastMessage: { text: string; senderId: string; createdAt: string } | null;
  lastMessageAt: string;
  unread: number;
  /** True when the other person has read everything and your message is the latest one. */
  seenByOther: boolean;
}

export interface MessagePage {
  items: MessageDTO[]; // oldest first
  nextCursor: string | null;
}

export interface NewsItemDTO {
  id: string;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
}

export type ContactInput = z.infer<typeof contactSchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;
export type CreateCommunityInput = z.infer<typeof createCommunitySchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
/** Editing a post changes its text only: the image, the price and any paid content stay as they were. */
export const updatePostSchema = z.object({
  content: z.string().trim().max(PLUS_POST_LENGTH),
  // Left out: the description stays as it is. Blank or null: removed.
  imageAlt: imageAltSchema.nullish(),
});

export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type CreatePostInput = z.infer<typeof createPostSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type PaginationInput = z.infer<typeof paginationSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type UpdatePrivacyInput = z.infer<typeof updatePrivacySchema>;

export interface PrivacyDTO {
  /** Other people cannot open this person's followers and following lists. */
  hideConnections: boolean;
}
export type CreateReportInput = z.infer<typeof createReportSchema>;
export type ResolveReportInput = z.infer<typeof resolveReportSchema>;
export type BanUserInput = z.infer<typeof banUserSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type ReportReason = (typeof REPORT_REASONS)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type Role = "user" | "admin";

export interface PublicUser {
  id: string;
  username: string;
  bio: string;
  avatarUrl: string | null;
  role: Role;
  /** Has an active Commune Plus subscription. */
  plus: boolean;
  createdAt: string;
}

/** The signed-in person's own account. Fields here are never sent about anyone else. */
export interface SelfUser extends PublicUser {
  emailVerified: boolean;
}

export interface AuthorDTO {
  id: string;
  username: string;
  avatarUrl: string | null;
  /** Has an active Commune Plus subscription. */
  plus: boolean;
}

export interface PostDTO {
  id: string;
  content: string;
  imageUrl: string | null;
  /** Size of the image in pixels when it was measured on upload; older posts have none. */
  imageWidth?: number | null;
  imageHeight?: number | null;
  /** The main colour of the image ("#rrggbb"), a placeholder until it loads; older posts have none. */
  imageColor?: string | null;
  /** The author's description of the image, for screen readers; null when not given. */
  imageAlt?: string | null;
  author: AuthorDTO;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  /** The viewer saved this post (bookmark). Only the viewer ever sees their own saves. */
  bookmarkedByMe: boolean;
  /** The community this post was made in, if any. */
  community: { slug: string; name: string } | null;
  /** Price in US cents, or null for a free post. */
  priceCents: number | null;
  /** True when the post is paid and the viewer has not unlocked it (and isn't the author). */
  locked: boolean;
  /** The paid content. Always null while `locked`, and for free posts. */
  premiumContent: string | null;
  createdAt: string;
  /** When the author last changed the text, or null if it was never edited. */
  editedAt: string | null;
  /** True on the author's profile for the post they pinned to the top. */
  pinned?: boolean;
}

export interface UserSummaryDTO {
  id: string;
  username: string;
  bio: string;
  avatarUrl: string | null;
  plus: boolean;
}

/** A person in a followers or following list, as seen by the signed-in viewer. */
export interface FollowListItemDTO extends UserSummaryDTO {
  /** The viewer follows this person. */
  followedByMe: boolean;
  /** This person follows the viewer. */
  followsYou: boolean;
}

/** A person suggested under "Who to follow". */
export interface SuggestedPersonDTO extends FollowListItemDTO {
  /** How many of the people the viewer follows also follow this person. */
  mutualCount: number;
}

export interface BillingDTO {
  plus: boolean;
  /** When Plus access ends (or the next renewal grace period ends). Null if never subscribed. */
  plusUntil: string | null;
  /** Subscription is cancelled: access continues until plusUntil, then stops. */
  cancelled: boolean;
  status: string | null;
  /** Next charge (or the end of the paid period). Null if never subscribed. */
  renewsAt: string | null;
  endsAt: string | null;
  /** The last renewal payment failed and the card needs updating. */
  pastDue: boolean;
  /** This server accepts Lemon Squeezy test-mode payments: nothing real is charged. */
  testMode: boolean;
  priceLabel: string;
  /** False when payments aren't set up on this server. */
  available: boolean;
}

export interface InsightsDTO {
  totals: {
    posts: number;
    views: number;
    likes: number;
    comments: number;
    followers: number;
    newFollowers30d: number;
  };
  /** One entry per day for the last 30 days, oldest first. */
  daily: { day: string; views: number }[];
  topPosts: {
    id: string;
    content: string;
    views: number;
    likes: number;
    comments: number;
    createdAt: string;
  }[];
}

export interface CommunityDTO {
  id: string;
  slug: string;
  name: string;
  description: string;
  memberCount: number;
  joinedByMe: boolean;
  /** "owner" for the creator, "member" for everyone else who joined, null if not a member. */
  myRole: "owner" | "member" | null;
  createdAt: string;
}

export interface CheckoutResponse {
  url: string;
}

export interface EarningsDTO {
  currency: string;
  sales: number;
  grossCents: number;
  feeCents: number;
  netCents: number;
}

export interface CommentDTO {
  id: string;
  postId: string;
  content: string;
  author: AuthorDTO;
  createdAt: string;
  editedAt: string | null;
}

export interface AuthResponse {
  user: SelfUser;
  accessToken: string;
}

/** GET /users/me/security-events */
export const securityEventsQuerySchema = z.object({
  cursor: z.string().max(40).optional(),
});

/** Things recorded in a person's security activity list. */
export const SECURITY_EVENT_TYPES = [
  "account_created",
  "sign_in",
  "password_reset",
  "password_changed",
  "email_verified",
  "account_locked",
  "token_created",
  "token_used",
  "token_revoked",
  "refresh_reuse",
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

/** One line of the security activity list. Only the owner can read their own. */
export interface SecurityEventDTO {
  id: string;
  type: SecurityEventType;
  /** A /24 (IPv4) or /48 (IPv6) network, never a full address. Null when unknown. */
  ip: string | null;
  /** "Browser on System". */
  device: string;
  createdAt: string;
}

/**
 * What a personal access token may do. Every scope is read-only (there are no write scopes yet).
 * Which routes each scope opens is decided in one place: apps/api/src/config/tokenScopes.ts.
 */
export const TOKEN_SCOPES = ["read:profile", "read:posts"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** Every token has an end date: one of these many days from creation. */
export const TOKEN_EXPIRY_DAYS = [7, 30, 90, 365] as const;
/** Most tokens one account may have at a time (not revoked, not expired). */
export const MAX_ACTIVE_TOKENS = 5;
/** Tokens start with this, so a leaked one is easy to recognise and scan for. */
export const TOKEN_PREFIX = "cmn_";

/** POST /users/me/tokens */
export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1, "Give the token a name").max(60),
  scopes: z
    .array(z.enum(TOKEN_SCOPES))
    .min(1, "Choose at least one scope")
    .max(TOKEN_SCOPES.length)
    .transform((list) => [...new Set(list)]),
  expiresInDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]),
});
export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;

/** A token as listed in Settings. The secret itself is never part of it. */
export interface ApiTokenDTO {
  id: string;
  name: string;
  /** The first characters of the token, to recognise it in a list. */
  prefix: string;
  scopes: TokenScope[];
  createdAt: string;
  expiresAt: string;
  /** Null until first used; then updated at most once an hour. */
  lastUsedAt: string | null;
}

/** The answer to creating a token: the only time the secret is ever shown. */
export interface CreatedApiTokenDTO extends ApiTokenDTO {
  token: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  /**
   * Post lists only: send as `after` to get the page just above this one, or null/absent when this
   * page starts at the top of the list.
   */
  previousCursor?: string | null;
}

export interface ProfileDTO extends PublicUser {
  postCount: number;
  followerCount: number;
  followingCount: number;
  followedByMe: boolean;
  banned: boolean;
  /** The lists are private and the viewer may not open them (never true for the owner or an admin). */
  connectionsHidden: boolean;
  /** How the viewer treats this person, or null. */
  blockKind: BlockKind | null;
}

export type NotificationType = "like" | "comment" | "follow";

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  actor: Pick<PublicUser, "id" | "username">;
  postId: string | null;
  read: boolean;
  createdAt: string;
}

/** How many more times the signed-in person may change their profile photo. */
export interface AvatarAllowance {
  limit: number;
  used: number;
  remaining: number;
  /** When the next change becomes possible, or null while some are left. */
  resetsAt: string | null;
}

export interface UploadResponse {
  url: string;
}

/** Step two of a direct-to-storage upload: tell the API which file the browser uploaded. */
export const completeUploadSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{32}$/, "Invalid upload id"),
  format: z.enum(["png", "jpg", "jpeg", "gif", "webp"]),
});

/** "server": send the file to the API. "direct": the browser uploads to cloud storage itself. */
export type UploadTicket =
  | { mode: "server" }
  | {
      mode: "direct";
      uploadUrl: string;
      apiKey: string;
      timestamp: string;
      publicId: string;
      allowedFormats: string;
      signature: string;
    };

export interface ReportDTO {
  id: string;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  reporter: Pick<PublicUser, "id" | "username">;
  /** null when the reported post has since been deleted */
  post: { id: string; content: string; imageUrl: string | null; author: AuthorDTO } | null;
  createdAt: string;
  resolvedAt: string | null;
}

// ---- Monitoring ----

/** Sent by the browser when something throws. Kept small: no personal data is needed. */
export const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(300),
  stack: z.string().max(2000).optional(),
  source: z.enum(["window", "promise", "react"]),
  /** Page path only, never the query string. */
  path: z.string().max(200).default("/"),
});
export type ClientErrorInput = z.infer<typeof clientErrorSchema>;

/** Only these characters can appear in a reported element description, script address or name. */
const SAFE_TEXT = /^[\w\-.:/@#[\]="' ]*$/;

/**
 * Sent by the browser when a click, tap or key press was slow. It says what was slow and which
 * scripts were running, never what was on the page: no text, no query string, no account.
 */
export const slowInteractionSchema = z.object({
  /** The route pattern, such as `/posts/:id`, never the real address. */
  route: z.string().trim().min(1).max(100).regex(SAFE_TEXT),
  /** A tag and at most one data attribute, such as `button[data-testid="like"]`. */
  target: z.string().trim().max(80).regex(SAFE_TEXT).default(""),
  /** How long the interaction took to the next paint, in milliseconds. */
  duration: z.number().int().min(0).max(60_000),
  scripts: z
    .array(
      z.object({
        /** Script address without query string or fragment. */
        source: z.string().max(200).regex(SAFE_TEXT),
        function: z.string().max(100).regex(SAFE_TEXT).default(""),
        duration: z.number().int().min(0).max(60_000),
      }),
    )
    .max(5)
    .default([]),
});
export type SlowInteractionInput = z.infer<typeof slowInteractionSchema>;

/** The worst interaction of one route and element over the last day, for the admin page. */
export interface SlowInteractionDTO {
  route: string;
  target: string;
  worst: number;
  count: number;
  lastSeen: string;
  scripts: SlowInteractionInput["scripts"];
}

export interface ErrorEventDTO {
  id: string;
  source: "api" | "web" | "csp";
  message: string;
  route: string;
  status: number | null;
  requestId?: string | null;
  stack: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  resolved: boolean;
}

// ---- Realtime (Socket.IO) ----

/** Events the API pushes to users through the realtime service. */
export type PushedEvent = "message:new" | "message:read" | "message:deleted" | "notification:new";

export interface MessageNewEvent {
  message: MessageDTO;
}
export interface MessageReadEvent {
  conversationId: string;
  readerId: string;
}

export interface MessageDeletedEvent {
  conversationId: string;
  messageId: string;
}
/** Sent between the two people in a conversation. */
export interface TypingEvent {
  conversationId: string;
  userId: string;
  typing: boolean;
}
export interface PresenceEvent {
  conversationId: string;
  userId: string;
  online: boolean;
}

// ---- Web Push ----

/**
 * Push subscriptions come from the browser, and the server sends a request to the address in
 * them. Only the real push services are accepted, so nobody can make the server call an
 * arbitrary address.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge, Android, Samsung
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari and iPhone
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge on Windows
];

export function isAllowedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

export const pushSubscribeSchema = z.object({
  endpoint: z
    .string()
    .max(600)
    .refine(isAllowedPushEndpoint, "This browser's push service is not supported"),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{60,120}$/, "Invalid key"),
    auth: z.string().regex(/^[A-Za-z0-9_-]{16,40}$/, "Invalid key"),
  }),
});
export type PushSubscribeInput = z.infer<typeof pushSubscribeSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().max(600) });

export const pushPreferencesSchema = z.object({
  messages: z.boolean(),
  social: z.boolean(),
});
export type PushPreferences = z.infer<typeof pushPreferencesSchema>;

export interface PushStatus {
  /** False when the server has no VAPID keys: hide the feature. */
  enabled: boolean;
  publicKey: string | null;
  preferences: PushPreferences;
}
/** GET /communities/:slug/members: a page of members, owner first, newest first. */
export const memberListQuerySchema = paginationSchema.omit({ feed: true });

/** A member of a community, as seen by the signed-in viewer. */
export interface CommunityMemberDTO extends FollowListItemDTO {
  /** "owner" for the creator, "member" for everyone else. */
  role: "owner" | "member";
}

/**
 * Stable, machine-readable codes in every API error body, next to the human `error` text. Clients
 * branch on the code, never on the wording, which may change or be translated.
 */
export const API_ERROR_CODES = [
  "BAD_REQUEST",
  "VALIDATION_FAILED",
  "INVALID_JSON",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "EMAIL_TAKEN",
  "PAYLOAD_TOO_LARGE",
  "URI_TOO_LONG",
  "RATE_LIMITED",
  "QUOTA_EXCEEDED",
  "HEADERS_TOO_LARGE",
  "INTERNAL",
  "BAD_GATEWAY",
  "SERVICE_UNAVAILABLE",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** The body of every API error response. */
export interface ApiErrorBody {
  error: string;
  code: ApiErrorCode;
  requestId: string;
  /** For VALIDATION_FAILED: the field that failed. */
  field?: string;
}
