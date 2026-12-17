import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectIndexScan, stagesOf, type Explained } from "./planHelpers.js";

// These tests need a real MongoDB. They run only when QUERY_PLAN_MONGODB_URI is set (CI does this
// in .github/workflows/query-plans.yml; see docs/TESTING.md to run them locally).
const uri = process.env.QUERY_PLAN_MONGODB_URI;

const PAGE = 21; // the feed reads one more than a page of 20 to know if there is a next page
const AUTHORS = Array.from({ length: 30 }, () => new Types.ObjectId());
const COMMUNITIES = Array.from({ length: 5 }, () => new Types.ObjectId());
const ME = new Types.ObjectId();
const HIDDEN = AUTHORS[29]!; // stands in for a blocked or muted author
const CONVERSATIONS = Array.from({ length: 10 }, () => new Types.ObjectId());

// The models are imported inside beforeAll so that importing this file never needs a database.
let Post: (typeof import("../models/Post.js"))["Post"];
let Notification: (typeof import("../models/Notification.js"))["Notification"];
let Message: (typeof import("../models/Message.js"))["Message"];

const explain = async (query: { explain: (v: "executionStats") => unknown }) =>
  (await query.explain("executionStats")) as unknown as Explained;

describe.skipIf(!uri)("query plans on a real MongoDB", () => {
  beforeAll(async () => {
    await mongoose.connect(uri!, { dbName: `commune_plans_${process.pid}` });
    ({ Post } = await import("../models/Post.js"));
    ({ Notification } = await import("../models/Notification.js"));
    ({ Message } = await import("../models/Message.js"));
    await Promise.all([Post.syncIndexes(), Notification.syncIndexes(), Message.syncIndexes()]);

    // Raw inserts skip validation on purpose: only the fields the queries touch matter here.
    const base = Date.now() - 10_000_000;
    await Post.collection.insertMany(
      Array.from({ length: 3000 }, (_, i) => ({
        _id: Types.ObjectId.createFromTime(Math.floor((base + i * 1000) / 1000)),
        author: AUTHORS[i % AUTHORS.length],
        community: i % 4 === 0 ? COMMUNITIES[i % COMMUNITIES.length] : null,
        content: `post number ${i}`,
        createdAt: new Date(base + i * 1000),
      })),
    );
    await Notification.collection.insertMany(
      Array.from({ length: 3000 }, (_, i) => ({
        user: i % 3 === 0 ? ME : new Types.ObjectId(),
        actor: AUTHORS[i % AUTHORS.length],
        read: i % 5 !== 0,
        createdAt: new Date(base + i * 1000),
      })),
    );
    await Message.collection.insertMany(
      Array.from({ length: 3000 }, (_, i) => ({
        _id: Types.ObjectId.createFromTime(Math.floor((base + i * 1000) / 1000)),
        conversation: CONVERSATIONS[i % CONVERSATIONS.length],
        sender: AUTHORS[i % 2],
        text: `message ${i}`,
        createdAt: new Date(base + i * 1000),
      })),
    );
  }, 60_000);

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("profile posts: one author, newest first", async () => {
    const plan = await explain(Post.find({ author: AUTHORS[0] }).sort({ _id: -1 }).limit(PAGE));
    expectIndexScan("profile posts", plan, { maxDocsExamined: PAGE });
  });

  it("following feed: several authors, newest first", async () => {
    const followed = AUTHORS.slice(0, 20);
    const plan = await explain(
      Post.find({ author: { $in: followed } })
        .sort({ _id: -1 })
        .limit(PAGE),
    );
    // A merge across 20 index ranges may look at a few extra documents per range.
    expectIndexScan("following feed", plan, { maxDocsExamined: PAGE + followed.length });
  });

  it("community feed: one community, newest first", async () => {
    const plan = await explain(
      Post.find({ community: COMMUNITIES[0] }).sort({ _id: -1 }).limit(PAGE),
    );
    expectIndexScan("community feed", plan, { maxDocsExamined: PAGE });
  });

  it("notifications: one person's newest 30", async () => {
    const plan = await explain(
      Notification.find({ user: ME, actor: { $nin: [HIDDEN] } })
        .sort({ createdAt: -1 })
        .limit(30),
    );
    expectIndexScan("notifications list", plan, { maxDocsExamined: 40 });
  });

  it("unread notification count: one person's unread rows", async () => {
    const plan = await explain(
      Notification.find({ user: ME, read: false, actor: { $nin: [HIDDEN] } }),
    );
    // Only this person's unread rows may be looked at (about 200 of 3000 here).
    expectIndexScan("unread notification count", plan, { maxDocsExamined: 250 });
  });

  it("messages: one conversation, newest first", async () => {
    const plan = await explain(
      Message.find({ conversation: CONVERSATIONS[0] }).sort({ _id: -1 }).limit(31),
    );
    expectIndexScan("conversation messages", plan, { maxDocsExamined: 31 });
  });

  it("the checker really fails on a collection scan with a readable message", async () => {
    const plan = await explain(Post.find({ content: "post number 5" }));
    expect(stagesOf(plan.queryPlanner.winningPlan)).toContain("COLLSCAN");
    expect(() => expectIndexScan("unindexed example", plan, { maxDocsExamined: 10 })).toThrow(
      /Query plan problem in "unindexed example": it reads the whole collection \(COLLSCAN\)/,
    );
  });
});
