import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { badRequest } from "../utils/errors.js";

/**
 * Validates req.body (or req.query). Parsed bodies replace req.body;
 * parsed queries are stored on res.locals.query.
 */
export const validate =
  (schema: ZodType, source: "body" | "query" = "body"): RequestHandler =>
  (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      // The rule's message and the field's name only, never the value that was sent.
      const issue = result.error.issues[0];
      const err = badRequest(issue?.message ?? "Invalid input", "VALIDATION_FAILED");
      const field = issue?.path.map(String).join(".");
      if (field) Object.assign(err, { field });
      return next(err);
    }
    if (source === "body") req.body = result.data;
    else res.locals.query = result.data;
    next();
  };
