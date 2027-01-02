# Database

Commune stores everything in MongoDB through Mongoose. The models live in
`apps/api/src/models/*.ts`, one file per collection, 23 collections in all.
This guide describes each collection: what it is for, its main fields (and
which are optional), the indexes it has and the queries they serve, how fast
it grows, and how long its rows are kept.

If this guide and the code disagree, the code wins. Update this guide in the
same pull request as any model change.

To change data that already exists, write a database migration instead of
editing a model: see [Database migrations](MIGRATIONS.md).

## Collections at a glance

| Collection | Model | What it holds | Retention |
| ---------- | ----- | ------------- | --------- |
| User | `models/User.ts` | Accounts | No TTL; anonymised on deletion |
| AuthToken | `models/AuthToken.ts` | One-time email tokens | TTL on `expiresAt` |
| RefreshToken | `models/RefreshToken.ts` | Sessions | TTL on `expiresAt` |
| Block | `models/Block.ts` | Blocks and mutes | No TTL; removed with the account |
| Bookmark | `models/Bookmark.ts` | Saved posts | No TTL; removed with the account |
| Comment | `models/Comment.ts` | Comments on posts | No TTL; removed with the post or account |
| Community | `models/Community.ts` | Communities | No TTL |
| ContactMessage | `models/ContactMessage.ts` | Contact form messages | 180 days |
| Conversation | `models/Conversation.ts` | One-to-one chats | No TTL; removed with the account |
| ErrorEvent | `models/ErrorEvent.ts` | Grouped errors | 30 days after `lastSeen` |
| Follow | `models/Follow.ts` | Follows | No TTL; removed with the account |
| Like | `models/Like.ts` | Likes | No TTL; removed with the post or account |
| Membership | `models/Membership.ts` | Community memberships | No TTL; removed with the account |
| Message | `models/Message.ts` | Chat messages | No TTL; removed with the account |
| NewsCache | `models/NewsCache.ts` | Cached headlines per topic | No TTL; overwritten on refresh |
| Notification | `models/Notification.ts` | Notifications | 180 days |
| Post | `models/Post.ts` | Posts | No TTL |
| PostView | `models/PostView.ts` | Daily post views | 90 days |
| Purchase | `models/Purchase.ts` | Unlocked posts (ledger) | No TTL; kept for accounting |
| PushSubscription | `models/PushSubscription.ts` | Push devices | No TTL; removed with the account |
| QuotaLog | `models/QuotaLog.ts` | Quota use | 26 hours |
| Report | `models/Report.ts` | Reports on posts | No TTL |
| Subscription | `models/Subscription.ts` | Commune Plus subscriptions | No TTL |
| WebhookEvent | `models/WebhookEvent.ts` | Payment events received | 90 days |

## Relations

```mermaid
flowchart LR
    User["User"]
    Post["Post"]
    Comment["Comment"]
    Like["Like"]
    Bookmark["Bookmark"]
    Follow["Follow"]
    Block["Block"]
    Community["Community"]
    Membership["Membership"]
    Conversation["Conversation"]
    Message["Message"]
    Notification["Notification"]
    Purchase["Purchase"]
    Subscription["Subscription"]
    PostView["PostView"]
    Report["Report"]
    AuthToken["AuthToken"]
    RefreshToken["RefreshToken"]
    PushSubscription["PushSubscription"]
    QuotaLog["QuotaLog"]
    NewsCache["NewsCache"]
    ErrorEvent["ErrorEvent"]
    ContactMessage["ContactMessage"]
    User -->|authors| Post
    User -->|writes| Comment
    User -->|likes| Like
    User -->|saves| Bookmark
    User -->|follows| Follow
    User -->|blocks| Block
    User -->|creates| Community
    User -->|joins| Membership
    User -->|chats in| Conversation
    User -->|sends| Message
    User -->|receives| Notification
    User -->|buys| Purchase
    User -->|subscribes| Subscription
    User -->|views| PostView
    User -->|reports| Report
    User -->|signs in with| AuthToken
    User -->|signs in with| RefreshToken
    User -->|push to| PushSubscription
    Post -->|has| Comment
    Post -->|has| Like
    Post -->|saved as| Bookmark
    Post -->|viewed in| PostView
    Post -->|bought in| Purchase
    Post -->|reported in| Report
    Post -->|notifies about| Notification
    Community -->|has| Membership
    Community -->|hosts| Post
    Conversation -->|has| Message
```

`QuotaLog`, `NewsCache`, `ErrorEvent` and `ContactMessage` have no relation to
another collection: a quota row records one use, a news row caches headlines
for a topic, an error row groups one kind of error, and a contact row is one
message from the contact form.

## Writes that may be lost

By default every write waits until most replica set members have it (`w: majority` on
Atlas). That is right for money, accounts, posts and messages. A few writes are cheap to
lose, so they use `lightWrite()` from `apps/api/src/config/lightWrite.ts`, which asks only the
primary to confirm (`w: 1`). The write is faster, and the worst case is that it is lost if the
primary fails over at that moment.

| Write | Why losing it is harmless |
| --- | --- |
| Post view record (`PostView` upsert in `trackView`) | One view may be counted again later. |
| Quota log insert (`consumeQuota`) | One use is not counted, which can only let one extra request through, never refuse a wrong one. |
| Slow interaction report | A sampled diagnostic. |
| Security activity line (`recordSecurityEvent`) | One line missing from a list that is only there to be recognised by the owner. |
| Error report repeat count (`recordError`) | A best-effort counter; the first report of an error and its alert mail use the default. |

Everything else keeps the default. Do not add a write to this list because it is slow;
add it only if losing it would never be noticed. `tests/lightWrite.test.ts` fails when
`lightWrite()` appears anywhere that is not listed here, so a new use is a deliberate change.

## Retention

These collections expire on their own, through a TTL index. MongoDB removes
the row once the date in the index has passed; the API never deletes these
rows itself.

| Collection | TTL index | Rows expire |
| ---------- | --------- | ----------- |
| AuthToken | `expiresAt`, `expireAfterSeconds: 0` | When `expiresAt` passes |
| RefreshToken | `expiresAt`, `expireAfterSeconds: 0` | When `expiresAt` passes |
| ContactMessage | `createdAt`, 180 days | 180 days after it was sent |
| ErrorEvent | `lastSeen`, 30 days | 30 days after the error last occurred |
| Notification | `createdAt`, `expireAfterSeconds: 180 days` | 180 days after it was created |
| PostView | `createdAt`, 90 days | 90 days after it was created |
| QuotaLog | `createdAt`, `expireAfterSeconds: 26 hours` | 26 hours after it was created |
| SecurityEvent | `createdAt`, 90 days | 90 days after it was created |
| WebhookEvent | `createdAt`, 90 days | 90 days after it was received |

Everything else has no TTL. Rows that belong to an account are removed when
the account is deleted, and rows that belong to a post are removed when the
post is deleted. See [Account deletion](#account-deletion) and
[Deleting a post](#deleting-a-post).

## Account deletion

Deleting an account is handled by `deleteAccount` in
`apps/api/src/services/accountDataService.ts`. The export a user can download
first (`GET /api/users/me/export`) is built by `exportAccountData` in the same
file, and covers the account's posts, comments, likes, follows, communities,
purchases, subscription, messages and security activity.

Before anything is removed, deletion is refused when the account is an admin,
when the typed confirmation does not match the username, or when the password
is wrong. A Lemon Squeezy subscription that is still billing (`active`,
`on_trial`, `past_due`, `paused` or `unpaid`) blocks deletion with a 409: the
subscription has to be cancelled first.

What deletion removes:

- The account's posts that nobody has paid for, through `removePost` (see
  [Deleting a post](#deleting-a-post)). Posts other people have paid for are
  kept, without the author's name, so buyers keep what they bought.
- Comments, likes, bookmarks, follows (both directions), blocks (both
  directions), memberships, notifications (sent and received), post views and security activity.
- Communities the account owns are handed on first (`settleOwnedCommunities` in
  `services/communityOwnership.ts`): the oldest remaining member who is not
  suspended becomes the owner. When nobody else is a member, the community is
  deleted with its posts, except posts other people have paid for, which stay
  without a community. Member counts are corrected as the account's own
  memberships are removed.
- The account's conversations and the messages in them.
- Push subscriptions, refresh tokens and auth tokens, so every session ends.

What it keeps:

- Payment records (`Purchase` rows), which must be kept for accounting.
- Paid posts, as above.

The `User` row itself is not deleted. It is turned into an empty shell:
`username` becomes `deleted_<id>`, `email` becomes
`deleted-<id>@deleted.invalid`, the bio and avatar are cleared, the account is
banned, email verification and Commune Plus access are removed, push is
switched off, and the password hash is replaced with a random one. The shell
keeps the `_id` so rows that must be kept (purchases, paid posts) still point
at something.

## Deleting a post

Removing a post (`removePost` in `apps/api/src/services/moderationService.ts`,
also used by account deletion and by admins) deletes the post itself and its
comments, likes, bookmarks and notifications, and removes its image file when
no other post uses it. Reports about the post are closed with it.

## User

One row per account. This is the collection everything else points at.

- **Fields:** `username` (unique, lowercase, 3-24 characters); `email`
  (unique, lowercase); `passwordHash` (never selected); `bio` (optional, max
  160 characters, default `""`); `avatarUrl` (optional, default `null`);
  `role` (`user` or `admin`, default `user`); `banned` (default `false`);
  `googleId` (optional, unique); `plusUntil` (optional, default `null`: when
  Commune Plus access ends); `emailVerified` (default `false`);
  `pinnedPost` (optional, a `Post` reference, default `null`);
  `hideConnections` (default `false`); `followerCount`, `followingCount` and
  `postCount` (default `0`, kept in step with the follows and posts they
  count, so a profile reads a field instead of counting rows; migration
  `0003` recounts them); `pushMessages` (default `true`);
  `pushSocial` (default `true`); `failedLogins` (default `0`, never
  selected); `lockUntil` (optional, default `null`, never selected);
  `sessionVersion` (default `0`, goes up with every new password).
  `createdAt` and `updatedAt` are added by Mongoose timestamps.
- **Indexes:** `username`, unique, with a case-insensitive collation (`en`,
  strength 2), so `Sam` and `sam` are the same account. `email` and
  `googleId` are unique; `avatarUrl` and `googleId` use sparse indexes, so
  rows without them are not indexed. `banned` has a partial index (`banned:
  true`) so suspended-author lookups scan only suspended accounts.
- **Growth:** One row per account.
- **Retention:** No TTL. Deleting an account turns the row into an empty
  shell instead of removing it; see [Account deletion](#account-deletion).
- **Suspended accounts in lists:** Every list excludes suspended accounts in
  the query: user lists (`search`, `members`, `followers`, `following`,
  `suggestions`) filter `banned: { $ne: true }` on `User`, while post and
  comment lists (`public/posts`, `public/posts/trending`, `posts`,
  `communities/:slug/posts`, `search/posts`, `posts/saved`, `posts/:id/comments`)
  exclude the cached `bannedAuthorIds()` list in MongoDB before limiting.
  `banUser`, `unbanUser`, and `deleteAccount` invalidate `banned:authors` before
  clearing the public feed cache so server-side feeds reflect bans immediately;
  public endpoints permit short-lived browser/CDN caching (`max-age`/`s-maxage`,
  `stale-while-revalidate`), and cached suggestions (`SUGGESTION_TTL_SECONDS =
  60`) may retain a banned user until their 60-second TTL expires.

## AuthToken

One-time tokens for email verification and password reset. Only the hash is
stored, so a leaked database cannot be used to verify an email or reset a
password.

- **Fields:** `user` (a `User` reference); `purpose` (`verify_email` or
  `reset_password`); `tokenHash` (unique; only the SHA-256 hash of the token
  is stored, never the token itself); `expiresAt`.
- **Indexes:** `user`; `tokenHash`, unique; `expiresAt`, TTL
  (`expireAfterSeconds: 0`).
- **Growth:** Short-lived: one row per email sent.
- **Retention:** MongoDB removes the row once `expiresAt` has passed.

## RefreshToken

Sessions. The same pattern as `AuthToken`: only the hash is stored.

- **Fields:** `user` (a `User` reference); `tokenHash` (unique, hash only);
  `sessionVersion` (default `0`: the account's `sessionVersion` when the
  session was authorised; a row with another number is refused); `expiresAt`.
- **Indexes:** `user`; `tokenHash`, unique; `expiresAt`, TTL
  (`expireAfterSeconds: 0`).
- **Growth:** One row per session. The token is rotated on every refresh:
  the old row is deleted and a new one is issued.
- **Retention:** MongoDB removes the row once `expiresAt` has passed.

## Block

A block or a mute of one person by another.

- **Fields:** `blocker`; `blocked`; `kind` (one of `BLOCK_KINDS`);
  `createdAt` only (no `updatedAt`).
- **Indexes:** `{ blocker, blocked }`, unique: one row per pair; answers "Did
  this person block or mute me?" when following, liking or commenting;
  `{ blocked, kind }`: answers "Did this person block me?" when messaging.
- **Growth:** One row per blocker/blocked pair.
- **Retention:** No TTL; removed with the account, in both directions.

## Bookmark

Saved posts.

- **Fields:** `post`; `user`; `createdAt` only.
- **Indexes:** `{ post, user }`, unique: one save per user per post;
  `{ user, _id: -1 }`: "My saved posts", newest first, paged by `_id`.
- **Growth:** One row per save.
- **Retention:** No TTL; removed with the account or the post.

## Comment

- **Fields:** `post`; `author`; `content` (required, trimmed, max 300
  characters). `createdAt` and `updatedAt` are added by Mongoose timestamps.
- **Indexes:** `{ post, _id }`: the comments of a post, paged by `_id`.
- **Growth:** One row per comment.
- **Retention:** No TTL; removed with the post or the account.

## Community

- **Fields:** `slug` (unique, lowercase, URL-safe; the community lives at
  `/c/<slug>`); `name` (max 40 characters); `description` (optional, default
  `""`, max 280 characters); `creator` (a `User` reference); `memberCount`
  (default `0`, kept in step with the `Membership` rows). `createdAt` and
  `updatedAt` are added by Mongoose timestamps.
- **Indexes:** `creator`; `{ memberCount: -1, _id: -1 }`: most popular first.
- **Growth:** One row per community.
- **Retention:** No TTL.

## ContactMessage

One row per message sent through the contact form.

- **Fields:** `name` (max 60 characters); `email` (max 120 characters);
  `message` (max 2000 characters); `createdAt` (default now).
- **Indexes:** `{ createdAt }`, TTL (`expireAfterSeconds: 180 days`).
- **Growth:** One row per message sent.
- **Retention:** 180 days.

## Conversation

One-to-one chat. A pair of people can only ever have one conversation.

- **Fields:** `key` (unique: the two user ids sorted and joined);
  `participants` (an array of `User` references); `lastMessageText` (default
  `""`); `lastMessageSender` (optional, default `null`);
  `lastMessageAt` (default now); `unread` (a map of user id to unread count);
  `clearedAt` (a map of user id to when that person cleared the chat).
- **Indexes:** `{ participants, lastMessageAt: -1 }`: the chat list, most
  recent first.
- **Growth:** One row per pair of people.
- **Retention:** No TTL; removed with the account.

## ErrorEvent

One row per distinct error, grouped by fingerprint, with a counter. Repeat
occurrences do not add rows.

- **Fields:** `fingerprint` (unique); `source` (`api`, `web` or `csp`);
  `message` (max 300 characters); `route` (optional, default `""`, max 200
  characters); `status` (optional, default `null`); `stack` (optional,
  default `""`, max 2000 characters); `requestId` (optional, default `null`,
  max 64 characters); `count` (default `1`); `firstSeen`; `lastSeen`;
  `resolved` (default `false`).
- **Indexes:** `fingerprint`, unique; `{ resolved, lastSeen: -1 }`: the admin
  error list, most recent first.
- **Growth:** One row per distinct error, not per occurrence; a repeat only
  raises `count` and moves `lastSeen`.
- **Retention:** Rows expire 30 days after `lastSeen`.

## Follow

- **Fields:** `follower`; `following`; `createdAt` only.
- **Indexes:** `{ follower, following }`, unique: one row per pair;
  `{ following, _id: -1 }`: a user's followers, newest first;
  `{ follower, _id: -1 }`: who a user follows, newest first.
- **Growth:** One row per follow.
- **Retention:** No TTL; removed with the account, in both directions.

## Like

- **Fields:** `post`; `user`; `createdAt` only.
- **Indexes:** `{ post, user }`, unique: one like per user per post.
- **Growth:** One row per like.
- **Retention:** No TTL; removed with the post or the account.

## Membership

- **Fields:** `user`; `community`; `role` (`owner` or `member`, default
  `member`). `createdAt` and `updatedAt` are added by Mongoose timestamps.
- **Indexes:** `{ user, community }`, unique: one membership per user per
  community; `{ community }`: the members of a community.
- **Growth:** One row per member per community.
- **Retention:** No TTL; removed with the account. `Community.memberCount` is
  decremented as memberships go.

## Message

- **Fields:** `conversation`; `sender`; `text` (max 1000 characters);
  `createdAt`.
- **Indexes:** `{ conversation, createdAt: -1 }`: the messages of a
  conversation, newest first.
- **Growth:** One row per message sent.
- **Retention:** No TTL; removed with the account (the conversation goes
  with it), when the sender deletes it, or when both people have cleared the
  chat past it.

## NewsCache

The latest headlines per topic, shared by every server instance.

- **Fields:** `topic` (unique); `items` (mixed content: the cached
  headlines); `fetchedAt`. `versionKey` is off.
- **Indexes:** `topic`, unique. No other indexes.
- **Growth:** One row per topic, overwritten when the headlines are fetched
  again.
- **Retention:** No TTL; a row is replaced, not deleted, on refresh.

## Notification

- **Fields:** `user` (the recipient); `actor` (who caused it); `type`
  (`like`, `comment` or `follow`); `post` (optional, default `null`);
  `read` (default `false`); `createdAt`.
- **Indexes:** `{ user, createdAt: -1 }`: a user's notifications, newest
  first; `{ user, read }`: the unread badge count; `{ post }`:
  notifications about a post; `{ createdAt }`, TTL
  (`expireAfterSeconds: 180 days`).
- **Growth:** One row per notification. Likes and follows are upserted, so
  toggling a like does not spam the recipient.
- **Retention:** 180 days.

## Post

- **Fields:** `author`; `content` (trimmed, max 2000 characters, default
  `""`); `imageUrl` (optional, default `null`); `imageWidth` and
  `imageHeight` (optional, default `null`, minimum 1); `imageColor` (optional,
  default `null`, `#rrggbb`); `community`
  (optional, default `null`); `priceCents` (optional, default `null`,
  minimum 100); `premiumContent` (optional, default `null`, max 5000
  characters); `editedAt` (optional, default `null`); `viewCount`,
  `likeCount` and `commentCount` (default `0`, kept in step with the rows
  they count). `createdAt` and `updatedAt` are added by Mongoose timestamps.
- **Indexes:** `{ author, _id: -1 }`: a user's posts, newest first;
  `{ community, _id: -1 }`: a community's posts; `{ createdAt: -1 }`: the
  trending window; `{ content: "text" }`: full-text search.
  `premiumContent` is deliberately not indexed, so search can never reveal
  paid content.
- **Growth:** One row per post.
- **Retention:** No TTL. Removing a post removes its comments, likes,
  bookmarks and notifications; see [Deleting a post](#deleting-a-post).

### Wrong like and comment counts

`likeCount` and `commentCount` are raised and lowered by a second write after
the like or comment itself. If that write fails, the number stays wrong. This
script finds such posts:

```bash
# Prints how many posts have a wrong count. Nothing is written.
npm run counts:check -w @commune/api

# Also writes the right numbers.
npm run counts:check -w @commune/api -- --fix
```

It reads 500 posts at a time and pauses between the batches, so it can run
while the site is in use. A post that looks wrong is read again after a second,
so a like that is being saved at that moment is normally not reported. On a post
that gets likes all the time the result can still be wrong by one; run the
script again at a quiet moment. A post that gets a like or comment right before
its repair is left for the next run. The output has only totals: no ids, names
or text.

## PostView

One row per viewer per post per day. Powers the view counts in Insights.

- **Fields:** `post`; `author`; `viewer`; `day` (`"YYYY-MM-DD"`, UTC);
  `createdAt`.
- **Indexes:** `{ post, viewer, day }`, unique: one view per viewer per post
  per day; `{ author, day }`: an author's views per day.
- **Growth:** At most one row per viewer per post per day.
- **Retention:** Rows expire after 90 days. Insights only looks back 30
  days.

## Purchase

One row per unlocked post per buyer. This is the ledger creators' earnings
are summed from.

- **Fields:** `user` (the buyer); `post`; `creator`; `amountCents`,
  `feeCents` and `creatorShareCents` (required, minimum 0; gross is fee plus
  creator share); `currency` (default `USD`); `provider` (`lemonsqueezy` or
  `mock`); `providerOrderId` (unique). `createdAt` and `updatedAt` are added
  by Mongoose timestamps.
- **Indexes:** `creator`; `{ user, post }`, unique: a buyer unlocks a given
  post once; `providerOrderId`, unique, so a webhook delivered twice cannot
  double-count a purchase.
- **Growth:** One row per unlock.
- **Retention:** No TTL, and kept when the account is deleted: payment
  records must be kept for accounting.

## PushSubscription

One browser or phone that agreed to receive push notifications.

- **Fields:** `user`; `endpoint` (unique, max 600 characters); `p256dh`;
  `auth`; `userAgent` (optional, default `""`, max 120 characters);
  `createdAt`.
- **Indexes:** `user`; `endpoint`, unique.
- **Growth:** One row per device.
- **Retention:** No TTL; removed with the account.

## QuotaLog

One row per use of something costly or abusable: an email sent, an upload, a
checkout.

- **Fields:** `bucket` (max 60 characters); `subject` (max 200 characters: a
  user id, an email, an IP address, or `"site"`); `createdAt`.
- **Indexes:** `{ bucket, subject, createdAt: -1 }`: how much of a quota a
  subject has used, newest first; `{ createdAt }`, TTL
  (`expireAfterSeconds: 26 hours`).
- **Growth:** One row per use; high volume, short-lived.
- **Retention:** 26 hours. The longest quota window used anywhere is 24
  hours.

## Report

- **Fields:** `reporter`; `post`; `reason` (one of `REPORT_REASONS`);
  `details` (optional, default `""`, max 300 characters); `status` (one of
  `REPORT_STATUSES`, default `open`); `resolvedBy` (optional, default
  `null`); `resolvedAt` (optional, default `null`); `createdAt`.
- **Indexes:** `{ reporter, post }`, unique: one report per person per post;
  `{ status, _id: -1 }`: the admin queue, newest first; `{ post }`: the
  reports about a post.
- **Growth:** At most one row per person per post.
- **Retention:** No TTL.

## SecurityEvent

One line of a person's security activity: something that happened to the account that the
owner may want to recognise. Shown to the owner in Settings, and only to them.

- **Fields:** `user`; `type` (`account_created`, `sign_in`, `password_reset`,
  `password_changed`, `email_verified` or `account_locked`); `ip`; `device`; `createdAt`.
- **What is kept:** `ip` is the network, never the address: a /24 for IPv4 and a /48 for
  IPv6 (`203.0.113.0/24`). `device` is "Browser on System" (`Firefox on Windows`), not the raw
  user agent. No tokens, passwords, session ids or full addresses are stored.
- **Written by:** `recordSecurityEvent` in `services/securityEvents.ts`, one line per call
  site. It never throws, so a failed write cannot stop a sign-in. It uses the lighter write
  concern (see [Writes that may be lost](#writes-that-may-be-lost)).
- **Indexes:** `{ user, _id: -1 }` for the list; `createdAt` with a 90 day TTL.
- **Growth:** One row per event, gone after 90 days.
- **Retention:** 90 days, included in the data export and deleted with the account.

## Subscription

One Commune Plus subscription per user, mirrored from Lemon Squeezy webhooks.

- **Fields:** `user` (unique); `provider` (`lemonsqueezy` or `mock`);
  `providerSubscriptionId` (unique); `providerCustomerId` (optional, default
  `null`); `status` (required: `on_trial`, `active`, `paused`, `past_due`,
  `unpaid`, `cancelled` or `expired`); `cancelled` (default `false`);
  `testMode` (default `false`); `renewsAt` and `endsAt` (optional, default
  `null`); `providerUpdatedAt` (required: webhooks can arrive out of order,
  so an older snapshot must never overwrite a newer one). `createdAt` and
  `updatedAt` are added by Mongoose timestamps.
- **Indexes:** `user`, unique; `providerSubscriptionId`, unique.
- **Growth:** One row per user.
- **Retention:** No TTL. A subscription that is still billing blocks account
  deletion; the row is not removed by `deleteAccount`.

## WebhookEvent

One payment event received from Lemon Squeezy, so that an event delivered twice is applied once.

- **Fields:** `eventHash` (unique: the SHA-256 of the raw body, because the provider sends no event
  id); `kind` (`paid`, `refunded` or `subscription`); `subjectId` (the provider's order or
  subscription id); `fullRefund` (default `false`); `status` (`processing`, `processed` or
  `failed`); `claimedAt`; `createdAt`. No payload and no buyer details are stored.
- **How it is used:** the row is written before the event is applied and marked `processed` after.
  A `failed` event, or one left in `processing` for 20 seconds by a crash, can be taken again by
  the provider's next retry. A subscription event that matches no account is also marked `failed`,
  so it can be resent. A payment whose order has a `fullRefund` row is not recorded.
- **Indexes:** `eventHash`, unique; `{ subjectId, fullRefund }` to find the refund of an order;
  `createdAt` with a 90 day TTL.
- **Growth:** One row per payment event, gone after 90 days.
- **Retention:** 90 days. This must stay longer than the 30 days after which an event is refused
  as too old, or an old event could be replayed once its row is gone.

## Adding a new model

Use this checklist when a feature needs a new collection. The contributing
guide links here.

1. Add the model in `apps/api/src/models/<Name>.ts`. Keep only the fields the
   feature needs, and say in the model which ones are optional.
2. Add an index for every query the feature runs, including the sort order.
   Add a unique index for every rule like "one per user per post". Do not add
   an index on the first fields of a longer one with the same directions and
   options: the longer one answers the same queries. A unique or TTL index is
   an exception, because it does more than that. `modelIndexes.test.ts` fails
   on a duplicate or covered index, and has a list for the few that are kept
   on purpose, each with a reason.
3. If rows should expire, add a TTL index on the date field and write the
   retention down in this guide.
4. If a row belongs to an account, remove it in `deleteAccount` and include
   it in `exportAccountData`
   (`apps/api/src/services/accountDataService.ts`). If it belongs to a post,
   remove it in `removePost` (`apps/api/src/services/moderationService.ts`).
5. Never store a secret or a token itself: store only its hash, as
   `AuthToken` and `RefreshToken` do. Never index paid content, as
   `Post.premiumContent` is not indexed.
6. Document the collection here: the at-a-glance table, the relations
   diagram and its own section, and keep the count of collections in step.
7. Add or update tests for the backend logic, and run `npm run typecheck`,
   `npm test`, `npm run lint` and `npm run format` before opening a pull
   request.
