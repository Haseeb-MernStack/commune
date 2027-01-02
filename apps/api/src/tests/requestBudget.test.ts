import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUDGET_RESERVE_MS,
  DEFAULT_REQUEST_BUDGET_MS,
  LONG_REQUEST_BUDGET_MS,
  MIN_QUERY_MS,
  budgetReport,
  isAborted,
  markAborted,
  nextQueryLimitMs,
  remainingMs,
  requestBudgetMs,
  runWithBudget,
} from "../config/requestBudget.js";
import { applyQueryTimeLimit } from "../config/queryTimeLimit.js";
import { budgetFor } from "../middleware/requestBudget.js";
import { Post } from "../models/Post.js";

afterEach(() => {
  delete process.env.REQUEST_BUDGET_MS;
  vi.restoreAllMocks();
});

/** A clock the test moves by hand. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("request budget", () => {
  it("does nothing outside a request", () => {
    expect(remainingMs()).toBe(Infinity);
    expect(nextQueryLimitMs(5000, "posts.find")).toBe(5000);
    expect(isAborted()).toBe(false);
  });

  it("uses 8 seconds by default and REQUEST_BUDGET_MS when set", () => {
    expect(requestBudgetMs()).toBe(DEFAULT_REQUEST_BUDGET_MS);
    process.env.REQUEST_BUDGET_MS = "3000";
    expect(requestBudgetMs()).toBe(3000);
    process.env.REQUEST_BUDGET_MS = "nonsense";
    expect(requestBudgetMs()).toBe(DEFAULT_REQUEST_BUDGET_MS);
  });

  it("gives each query what is left, at most the ceiling, and the budget shrinks as time passes", () => {
    const c = clock();
    runWithBudget(
      8000,
      () => "GET /x",
      () => {
        expect(nextQueryLimitMs(5000, "a.find")).toBe(5000);
        c.advance(4000);
        expect(remainingMs()).toBe(4000);
        expect(nextQueryLimitMs(5000, "b.find")).toBe(3750); // 4000 left minus the reserve
        c.advance(3500);
        expect(nextQueryLimitMs(5000, "c.find")).toBe(250);
      },
      c.now,
    );
  });

  it("never gives less than the minimum, and refuses once only the reserve is left", () => {
    const c = clock();
    runWithBudget(
      8000,
      () => "GET /x",
      () => {
        c.advance(8000 - BUDGET_RESERVE_MS - 40); // 290 left: limit = 40 -> clamped up to the minimum
        expect(nextQueryLimitMs(5000, "a.find")).toBe(MIN_QUERY_MS);
        c.advance(100);
        expect(nextQueryLimitMs(5000, "b.find")).toBeNull();
      },
      c.now,
    );
  });

  it("refuses queries after the client has gone", () => {
    runWithBudget(
      8000,
      () => "GET /x",
      () => {
        expect(nextQueryLimitMs(5000, "a.find")).toBe(5000);
        markAborted();
        expect(isAborted()).toBe(true);
        expect(nextQueryLimitMs(5000, "b.find")).toBeNull();
      },
    );
  });

  it("reports the route and the stage that used the most time", () => {
    const c = clock();
    runWithBudget(
      8000,
      () => "GET /api/feed",
      () => {
        nextQueryLimitMs(5000, "posts.find");
        c.advance(300);
        nextQueryLimitMs(5000, "users.find");
        c.advance(7000);
        nextQueryLimitMs(5000, "likes.find");
        c.advance(600);
        expect(nextQueryLimitMs(5000, "last.find")).toBeNull();
        const report = budgetReport();
        expect(report?.route).toBe("GET /api/feed");
        expect(report?.elapsedMs).toBe(7900);
        expect(report?.slowestStage).toBe("users.find (7000 ms)");
      },
      c.now,
    );
  });

  it("gives the long routes a longer budget", () => {
    expect(budgetFor("GET", "/api/posts")).toBe(DEFAULT_REQUEST_BUDGET_MS);
    expect(budgetFor("DELETE", "/api/users/me")).toBe(LONG_REQUEST_BUDGET_MS);
    expect(budgetFor("GET", "/api/users/me/export")).toBe(LONG_REQUEST_BUDGET_MS);
    expect(budgetFor("GET", "/api/admin/errors")).toBe(LONG_REQUEST_BUDGET_MS);
  });
});

describe("query limit inside a request", () => {
  it("shortens the database limit near the end of the budget", () => {
    const c = clock();
    runWithBudget(
      8000,
      () => "GET /x",
      () => {
        c.advance(6000);
        const query = Post.find({});
        applyQueryTimeLimit(query as never);
        expect(query.getOptions().maxTimeMS).toBe(1750);
      },
      c.now,
    );
  });

  it("does not send a query once the budget is used: generic 503", () => {
    const c = clock();
    runWithBudget(
      8000,
      () => "GET /x",
      () => {
        c.advance(8000);
        const query = Post.find({});
        expect(() => applyQueryTimeLimit(query as never)).toThrow(/busy right now/);
        try {
          applyQueryTimeLimit(query as never);
        } catch (err) {
          expect((err as { status: number }).status).toBe(503);
          expect((err as { details: { reason: string } }).details.reason).toBe("request budget");
        }
      },
      c.now,
    );
  });

  it("keeps a limit the query set itself, but still refuses when the budget is gone", () => {
    const c = clock();
    runWithBudget(
      8000,
      () => "GET /x",
      () => {
        const query = Post.find({}).maxTimeMS(20_000);
        applyQueryTimeLimit(query as never);
        expect(query.getOptions().maxTimeMS).toBe(20_000);
        c.advance(8000);
        expect(() => applyQueryTimeLimit(Post.find({}) as never)).toThrow();
      },
      c.now,
    );
  });
});
