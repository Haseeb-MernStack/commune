import type { Request, Response } from "express";
import mongoose from "mongoose";
import type { ConversationDTO, MessageDTO, MessagePage } from "@commune/shared";
import { logger } from "../config/logger.js";
import { Conversation } from "../models/Conversation.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { badRequest, forbidden, notFound } from "../utils/errors.js";
import { pushConfigured, pushToUser } from "../services/pushService.js";
import { assertCanMessage, blockedByMeIds } from "../services/blockService.js";
import { emitToUsers } from "../services/realtime.js";
import { cachedUnread, invalidateUnread } from "../services/unreadCounts.js";
import { runInBackground } from "../utils/background.js";
import { isPlusActive } from "../utils/plan.js";
import { handle } from "../utils/serializers.js";
import { findByUsername } from "./userController.js";

const PREVIEW_LENGTH = 120;
const USER_FIELDS = "username bio avatarUrl plusUntil banned";
const conversationEmitQueues = new Map<string, Promise<unknown>>();

/**
 * Serializes background realtime emits per conversation so out-of-order HTTP
 * latency cannot deliver message B before message A.
 */
function enqueueConversationEmit(convoId: string, task: () => Promise<unknown>): Promise<unknown> {
  const prev = conversationEmitQueues.get(convoId) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      if (conversationEmitQueues.get(convoId) === next) {
        conversationEmitQueues.delete(convoId);
      }
    });
  conversationEmitQueues.set(convoId, next);
  return next;
}

interface LeanUser {
  _id: unknown;
  username: string;
  bio?: string;
  avatarUrl?: string | null;
  plusUntil?: Date | null;
}
interface LeanConversation {
  _id: unknown;
  participants: unknown[];
  lastMessageText?: string;
  lastMessageSender?: unknown;
  lastMessageAt: Date;
  unread?: Record<string, number> | null;
  clearedAt?: Record<string, Date | string> | null;
}
interface LeanMessage {
  _id: unknown;
  conversation: unknown;
  sender: unknown;
  text: string;
  createdAt: Date;
}

const str = (v: unknown) => String(v);
const pairKey = (a: string, b: string) => [a, b].sort().join(":");

function clearedAtFor(c: LeanConversation, userId: string): Date | null {
  const value = c.clearedAt?.[userId];
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toMessageDTO(m: LeanMessage): MessageDTO {
  return {
    id: str(m._id),
    conversationId: str(m.conversation),
    senderId: str(m.sender),
    text: m.text,
    createdAt: m.createdAt.toISOString(),
  };
}

function toConversationDTO(c: LeanConversation, me: string, other: LeanUser): ConversationDTO {
  const counts = c.unread && typeof c.unread === "object" ? c.unread : {};
  const unread = Number(counts[me] ?? 0);
  const otherUnread = Number(counts[str(other._id)] ?? 0);
  const clearedAt = clearedAtFor(c, me);
  const showPreview = Boolean(c.lastMessageText) && (!clearedAt || c.lastMessageAt > clearedAt);
  return {
    id: str(c._id),
    other: {
      id: str(other._id),
      username: handle(other.username),
      bio: other.bio ?? "",
      avatarUrl: other.avatarUrl ?? null,
      plus: isPlusActive(other.plusUntil),
    },
    lastMessage:
      showPreview && c.lastMessageText
        ? {
            text: c.lastMessageText,
            senderId: str(c.lastMessageSender),
            createdAt: c.lastMessageAt.toISOString(),
          }
        : null,
    lastMessageAt: c.lastMessageAt.toISOString(),
    unread,
    seenByOther:
      Boolean(c.lastMessageSender) && str(c.lastMessageSender) === me && otherUnread === 0,
  };
}

/** Loads a conversation and makes sure the caller is one of its two participants. */
async function loadConversation(id: string | undefined, me: string) {
  if (!id || !mongoose.isValidObjectId(id)) throw notFound("Conversation not found");
  const convo = (await Conversation.findById(id).lean()) as LeanConversation | null;
  // Same answer for "doesn't exist" and "not yours" so ids can't be probed.
  if (!convo || !convo.participants.some((p) => str(p) === me))
    throw notFound("Conversation not found");
  const otherId = convo.participants.map(str).find((p) => p !== me);
  return { convo, otherId: otherId ?? me };
}

/** Push notification for the recipient when they are not looking at the site. Never throws. */
async function notifyByPush(convoId: string, me: string, otherId: string, text: string) {
  if (!pushConfigured()) return;
  try {
    const sender = (await User.findById(me).select("username").lean()) as {
      username?: string;
    } | null;
    await pushToUser(otherId, "message", {
      title: `@${sender?.username ?? "Someone"}`,
      body: text,
      url: `/messages/${convoId}`,
      tag: `msg-${convoId}`,
    });
  } catch (err) {
    // The message is already saved and delivered live; a push failure must not fail the send.
    logger.warn({ err: String(err), convoId }, "Message push failed");
  }
}

async function saveMessage(convoId: string, me: string, otherId: string, text: string) {
  const message = await Message.create({ conversation: convoId, sender: me, text });
  await Conversation.updateOne(
    { _id: convoId },
    {
      $set: {
        lastMessageText: text.slice(0, PREVIEW_LENGTH),
        lastMessageSender: me,
        lastMessageAt: message.createdAt,
      },
      $inc: { [`unread.${otherId}`]: 1 },
    },
  );
  await invalidateUnread("messages", otherId);
  const dto = toMessageDTO(message.toObject() as unknown as LeanMessage);
  // Live delivery to the recipient, and to the sender's other tabs and devices.
  runInBackground(
    () =>
      enqueueConversationEmit(convoId, () =>
        emitToUsers([me, otherId], "message:new", { message: dto }),
      ),
    "realtime message:new",
  );
  runInBackground(() => notifyByPush(convoId, me, otherId, text), "message push");
  return dto;
}

async function refreshConversationPreview(convoId: string, guardAt: Date) {
  const latest = (await Message.findOne({ conversation: convoId })
    .sort({ _id: -1 })
    .lean()) as unknown as LeanMessage | null;
  // Only write if the preview is not newer than what we are repairing, so a
  // message sent meanwhile keeps its preview.
  const guard = latest && latest.createdAt > guardAt ? latest.createdAt : guardAt;
  await Conversation.updateOne(
    { _id: convoId, lastMessageAt: { $lte: guard } },
    {
      $set: latest
        ? {
            lastMessageText: latest.text.slice(0, PREVIEW_LENGTH),
            lastMessageSender: latest.sender,
            lastMessageAt: latest.createdAt,
          }
        : { lastMessageText: "", lastMessageSender: null },
    },
  );
}

/** Filters conversations to those whose other participant exists, is not banned, and is not blocked by `me`. */
async function visibleConversations(convos: LeanConversation[], me: string, req?: Request) {
  if (convos.length === 0) return [];
  const otherIds = convos.map((c) => c.participants.map(str).find((p) => p !== me) ?? me);
  const [users, blockedIds] = await Promise.all([
    User.find({ _id: { $in: otherIds } })
      .select(USER_FIELDS)
      .lean() as unknown as Promise<(LeanUser & { banned?: boolean })[]>,
    blockedByMeIds(me, req),
  ]);
  const byId = new Map(users.map((u) => [str(u._id), u]));
  const blocked = new Set(blockedIds.map(String));

  const visible: { convo: LeanConversation; other: LeanUser }[] = [];
  convos.forEach((c, i) => {
    const other = byId.get(otherIds[i]!);
    if (other && !other.banned && !blocked.has(str(other._id))) {
      visible.push({ convo: c, other });
    }
  });
  return visible;
}

/** GET /messages: your conversations, most recent first. */
export async function listConversations(req: Request, res: Response) {
  const me = req.userId!;
  const convos = (await Conversation.find({ participants: me })
    .sort({ lastMessageAt: -1 })
    .limit(50)
    .lean()) as unknown as LeanConversation[];

  const visible = await visibleConversations(convos, me, req);
  res.json(visible.map(({ convo, other }) => toConversationDTO(convo, me, other)));
}

/** The unread conversation count for the badge, shared with GET /me/counts. */
export async function countUnreadMessages(me: string) {
  return cachedUnread("messages", me, async () => {
    const convos = (await Conversation.find({
      participants: me,
      [`unread.${me}`]: { $gt: 0 },
    })
      .select("participants")
      .lean()) as unknown as LeanConversation[];
    return (await visibleConversations(convos, me)).length;
  });
}

/** GET /messages/unread-count: how many visible conversations have unread messages. */
export async function unreadCount(req: Request, res: Response) {
  const count = await countUnreadMessages(req.userId!);
  res.json({ count });
}

/** GET /messages/:id: a page of messages (newest page first request; older via cursor; newer via after). */
export async function getMessages(req: Request, res: Response) {
  const me = req.userId!;
  const { convo, otherId } = await loadConversation(req.params.id, me);
  // Retry leftover cleanup if an earlier clear could not finish it.
  // A failure here must not fail the read; the next open retries again.
  try {
    await cleanupClearedMessages(convo, me, otherId);
  } catch (err) {
    console.error("leftover message cleanup failed", err);
  }
  const { cursor, after, limit } = res.locals.query as {
    cursor?: string;
    after?: string;
    limit?: number;
  };

  const clearedAt = clearedAtFor(convo, me);
  const conversationFilter = {
    conversation: str(convo._id),
    ...(clearedAt ? { createdAt: { $gt: clearedAt } } : {}),
  };

  // Catch-up mode: return messages newer than `after` (oldest first, capped at 100) plus conversation metadata.
  if (after) {
    const cap = Math.min(limit ?? 100, 100);
    const [rows, other] = await Promise.all([
      Message.find({
        ...conversationFilter,
        _id: { $gt: new mongoose.Types.ObjectId(after) },
      })
        .sort({ _id: 1 })
        .limit(cap)
        .lean() as unknown as Promise<LeanMessage[]>,
      User.findById(otherId).select(USER_FIELDS).lean() as unknown as Promise<LeanUser | null>,
    ]);
    const result: MessagePage & { conversation?: ConversationDTO } = {
      items: rows.map(toMessageDTO),
      nextCursor: null,
    };
    if (other) result.conversation = toConversationDTO(convo, me, other);
    res.json(result);
    return;
  }

  const effectiveLimit = Math.min(limit ?? 30, 50);

  // New cursors are message ids. An old cursor (an ISO timestamp from a tab opened before this
  // change) keeps the previous timestamp paging so that tab still loads its older messages.
  const idCursor = cursor && /^[a-f0-9]{24}$/i.test(cursor) ? cursor : null;
  const before = cursor && !idCursor ? new Date(cursor) : null;
  if (before && Number.isNaN(before.getTime())) throw badRequest("Invalid cursor");

  const pageQuery = idCursor
    ? Message.find({
        ...conversationFilter,
        _id: { $lt: new mongoose.Types.ObjectId(idCursor) },
      }).sort({ _id: -1 })
    : before
      ? Message.find({
          ...conversationFilter,
          createdAt: { $lt: before, ...(clearedAt ? { $gt: clearedAt } : {}) },
        }).sort({ createdAt: -1 })
      : Message.find(conversationFilter).sort({ _id: -1 });

  // The page of messages and the other person's profile do not depend on each other.
  const [rows, other] = await Promise.all([
    pageQuery.limit(effectiveLimit + 1).lean() as unknown as Promise<LeanMessage[]>,
    User.findById(otherId).select(USER_FIELDS).lean() as unknown as Promise<LeanUser | null>,
  ]);

  const hasMore = rows.length > effectiveLimit;
  const page = rows.slice(0, effectiveLimit); // newest first
  const nextCursor = hasMore ? String(page[page.length - 1]!._id) : null;

  // Opening the latest page counts as reading the conversation.
  if (!cursor && Number(convo.unread?.[me] ?? 0) > 0) {
    await Conversation.updateOne({ _id: str(convo._id) }, { $set: { [`unread.${me}`]: 0 } });
    runInBackground(
      () =>
        emitToUsers([otherId], "message:read", {
          conversationId: str(convo._id),
          readerId: me,
        }),
      "realtime message:read",
    );
    await invalidateUnread("messages", me);
  }

  const result: MessagePage & { conversation?: ConversationDTO } = {
    items: page.reverse().map(toMessageDTO), // oldest first for display
    nextCursor,
  };
  if (!cursor && other) result.conversation = toConversationDTO(convo, me, other);
  res.json(result);
}

/** POST /messages/:id: reply in an existing conversation. */
export async function send(req: Request, res: Response) {
  const me = req.userId!;
  const { convo, otherId } = await loadConversation(req.params.id, me);
  const other = (await User.findById(otherId).select("banned").lean()) as {
    banned?: boolean;
  } | null;
  if (!other || other.banned) throw forbidden("You can't message this account");
  await assertCanMessage(me, otherId);
  res.status(201).json(await saveMessage(str(convo._id), me, otherId, req.body.text));
}

/** POST /messages/with/:username: send to a person, creating the conversation if needed. */
export async function start(req: Request, res: Response) {
  const me = req.userId!;
  const target = await findByUsername(req.params.username);
  const targetId = str(target._id);
  if (targetId === me) throw badRequest("You can't message yourself");
  if (target.banned) throw forbidden("You can't message this account");

  await assertCanMessage(me, targetId);

  const key = pairKey(me, targetId);
  const convo = (await Conversation.findOneAndUpdate(
    { key },
    { $setOnInsert: { key, participants: [me, targetId], lastMessageAt: new Date() } },
    { upsert: true, returnDocument: "after" },
  ).lean()) as unknown as LeanConversation;

  const message = await saveMessage(str(convo._id), me, targetId, req.body.text);
  res.status(201).json({ conversationId: str(convo._id), message });
}

/** POST /messages/:id/read: the person is looking at the conversation, so mark it read. */
export async function markRead(req: Request, res: Response) {
  const me = req.userId!;
  const { convo, otherId } = await loadConversation(req.params.id, me);
  if (Number(convo.unread?.[me] ?? 0) > 0) {
    await Conversation.updateOne({ _id: str(convo._id) }, { $set: { [`unread.${me}`]: 0 } });
    await invalidateUnread("messages", me);
    runInBackground(
      () =>
        emitToUsers([otherId], "message:read", {
          conversationId: str(convo._id),
          readerId: me,
        }),
      "realtime message:read",
    );
  }
  res.status(204).end();
}

/** DELETE /messages/:id/:messageId: delete your own message for everyone. */
export async function deleteMessage(req: Request, res: Response) {
  const me = req.userId!;
  const { convo, otherId } = await loadConversation(req.params.id, me);
  const messageId = req.params.messageId;
  if (!messageId || !mongoose.isValidObjectId(messageId)) throw notFound("Message not found");

  const message = (await Message.findOne({
    _id: messageId,
    conversation: str(convo._id),
    sender: me,
  }).lean()) as unknown as LeanMessage | null;
  // Same answer for missing and not yours, so ids can't be probed.
  if (!message) throw notFound("Message not found");

  // The other person's unread messages are my newest ones, as many as their
  // counter says. Deleting one of those lowers the counter, wherever it sits.
  const otherUnread = Number(convo.unread?.[otherId] ?? 0);
  let wasUnread = false;
  if (otherUnread > 0) {
    const unreadIds = (await Message.find({ conversation: str(convo._id), sender: me })
      .sort({ _id: -1 })
      .limit(otherUnread)
      .select("_id")
      .lean()) as unknown as { _id: unknown }[];
    wasUnread = unreadIds.some((m) => str(m._id) === messageId);
  }

  await Message.deleteOne({ _id: message._id });
  await refreshConversationPreview(str(convo._id), message.createdAt);

  if (wasUnread) {
    // Decrement atomically and only while still positive, so a concurrent
    // read or send is not overwritten.
    await Conversation.updateOne(
      { _id: str(convo._id), [`unread.${otherId}`]: { $gt: 0 } },
      { $inc: { [`unread.${otherId}`]: -1 } },
    );
  }
  await invalidateUnread("messages", otherId);
  await enqueueConversationEmit(str(convo._id), () =>
    emitToUsers([me, otherId], "message:deleted", {
      conversationId: str(convo._id),
      messageId,
    }),
  );
  res.status(204).end();
}

/** Removes messages both people have cleared. Safe to run again, so a failed cleanup is retried on the next open. */
async function cleanupClearedMessages(
  convo: LeanConversation,
  me: string,
  otherId: string,
  myClearedAt?: Date,
) {
  const mine = myClearedAt ?? clearedAtFor(convo, me);
  const theirs = clearedAtFor(convo, otherId);
  if (!mine || !theirs) return;
  const earlier = mine < theirs ? mine : theirs;
  try {
    await Message.deleteMany({ conversation: str(convo._id), createdAt: { $lte: earlier } });
  } catch {
    await Message.deleteMany({ conversation: str(convo._id), createdAt: { $lte: earlier } });
  }
  await refreshConversationPreview(str(convo._id), earlier);
}

/** DELETE /messages/:id: clear this chat from my view only. */
export async function clearChat(req: Request, res: Response) {
  const me = req.userId!;
  const { convo, otherId } = await loadConversation(req.params.id, me);
  const now = new Date();

  // Read the updated document back, so if both people clear at the same moment,
  // the second write still sees the first person's clear time and runs the cleanup.
  const updated = (await Conversation.findOneAndUpdate(
    { _id: str(convo._id) },
    { $set: { [`clearedAt.${me}`]: now, [`unread.${me}`]: 0 } },
    { returnDocument: "after" },
  ).lean()) as unknown as LeanConversation | null;

  // A message that arrived after the clear boundary is still unread.
  const arrivedAfter = await Message.countDocuments({
    conversation: str(convo._id),
    sender: otherId,
    createdAt: { $gt: now },
  });
  if (arrivedAfter > 0) {
    await Conversation.updateOne(
      { _id: str(convo._id) },
      { $set: { [`unread.${me}`]: arrivedAfter } },
    );
  }

  await cleanupClearedMessages(updated ?? convo, me, otherId, now);
  await invalidateUnread("messages", me);
  res.status(204).end();
}
