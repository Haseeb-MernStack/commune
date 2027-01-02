import "./environment.js";
import { beforeEach, vi } from "vitest";

// Write routes run requireActive, which looks the user up in MongoDB. These tests have no
// database, so by default every test gets an active regular user. A test that needs something
// else (an admin, a suspended user) calls mockUser(...) itself, which overrides this.
beforeEach(async () => {
  const { clearPublicFeedCache } = await import("../controllers/publicController.js");
  await clearPublicFeedCache();
  const { mockUser } = await import("./helpers.js");
  mockUser({ role: "user", banned: false });
  // Usage limits are counted in MongoDB; with no database, nothing is ever over the limit.
  // quota.test.ts replaces these with a working in-memory version.
  const { QuotaLog } = await import("../models/QuotaLog.js");
  vi.spyOn(QuotaLog, "insertMany").mockResolvedValue([] as never);
  vi.spyOn(QuotaLog, "countDocuments").mockResolvedValue(0 as never);
  vi.spyOn(QuotaLog, "deleteMany").mockResolvedValue({} as never);

  // The security activity list is written to MongoDB; with no database, writes are accepted and
  // dropped. securityEvents.test.ts replaces this to look at what is written.
  const { SecurityEvent } = await import("../models/SecurityEvent.js");
  vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([] as never);

  // Payment webhooks are written down in MongoDB before they are applied; with no database, every
  // event is new and no order was refunded. webhookEvents.test.ts uses a working in-memory version.
  const { WebhookEvent } = await import("../models/WebhookEvent.js");
  vi.spyOn(WebhookEvent, "findOneAndUpdate").mockResolvedValue(null as never);
  vi.spyOn(WebhookEvent, "updateOne").mockResolvedValue({} as never);
  vi.spyOn(WebhookEvent, "exists").mockResolvedValue(null as never);

  // Nobody has muted or blocked anyone, unless a test says otherwise.
  const { Block } = await import("../models/Block.js");
  const none = () => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "sort", "limit", "populate"]) q[m] = () => q;
    q.lean = () => Promise.resolve([]);
    return q;
  };
  vi.spyOn(Block, "find").mockImplementation((() => none()) as never);
  vi.spyOn(Block, "findOne").mockImplementation((() => ({
    select: () => ({ lean: () => Promise.resolve(null) }),
  })) as never);
  vi.spyOn(Block, "exists").mockResolvedValue(null as never);
  vi.spyOn(Block, "deleteMany").mockResolvedValue({} as never);

  // The follower, following and post counters on the user are adjusted with an update next to
  // each write. With no database those updates are accepted and dropped; profileCounts.test.ts
  // looks at what they contain. Also default to no suspended accounts unless a test stubs User.find.
  const { User } = await import("../models/User.js");
  vi.spyOn(User, "find").mockImplementation((() => none()) as never);
  vi.spyOn(User, "updateOne").mockResolvedValue({} as never);
  vi.spyOn(User, "updateMany").mockResolvedValue({} as never);
});
