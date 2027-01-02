import type { RequestHandler } from "express";
import {
  LONG_REQUEST_BUDGET_MS,
  markAborted,
  requestBudgetMs,
  runWithBudget,
} from "../config/requestBudget.js";

/** Routes that legitimately do a lot of work in one request get the longer budget. */
const LONG_ROUTES = [
  { method: "DELETE", path: /^\/api\/users\/me\/?$/ },
  { method: "GET", path: /^\/api\/users\/me\/export\/?$/ },
  { method: "*", path: /^\/api\/admin\// },
];

export const budgetFor = (method: string, path: string): number =>
  LONG_ROUTES.some((r) => (r.method === "*" || r.method === method) && r.path.test(path))
    ? Math.max(LONG_REQUEST_BUDGET_MS, requestBudgetMs())
    : requestBudgetMs();

/**
 * Starts the request's time budget (see config/requestBudget.ts) and notes when the client
 * disconnects before the answer is finished, so the request stops starting new queries.
 */
export const requestBudget: RequestHandler = (req, res, next) => {
  const path = req.originalUrl.split("?")[0] ?? "";
  runWithBudget(
    budgetFor(req.method, path),
    () => `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`,
    () => {
      res.on("close", () => {
        if (!res.writableFinished) markAborted();
      });
      next();
    },
  );
};
