import mongoose, { type Aggregate, type Query, type Schema } from "mongoose";
import { AppError } from "../utils/errors.js";
import { budgetReport, nextQueryLimitMs } from "./requestBudget.js";

/**
 * A time limit on every database query, so one slow or unindexed query fails fast with a clear
 * error instead of holding a pooled connection until the whole function times out.
 *
 * Registered with `mongoose.plugin`, which only reaches models compiled afterwards: this module
 * is imported first in app.ts (before the routes load the models) and in the test setup.
 * Deliberately free of config imports (env, logger), so importing it early cannot read the
 * environment before it is set.
 */

/** Default limit in milliseconds; `DB_QUERY_MAX_TIME_MS` overrides it. */
export const DEFAULT_QUERY_MAX_TIME_MS = 5000;

export function queryMaxTimeMs(): number {
  const fromEnv = Number(process.env.DB_QUERY_MAX_TIME_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_QUERY_MAX_TIME_MS;
}

const QUERY_OPS = [
  "find",
  "findOne",
  "countDocuments",
  "distinct",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "updateOne",
  "updateMany",
  "deleteOne",
  "deleteMany",
] as const;

/**
 * Sets the limit on a query unless it already has one (a known heavy admin query). Inside a
 * request the limit is the smaller of the default and what is left of the request budget; when
 * nothing is left, or the client has gone, the query is not sent and the generic 503 is thrown.
 */
export function applyQueryTimeLimit(query: Query<unknown, unknown>): void {
  const name = `${query.model?.collection?.name}.${(query as unknown as { op?: string }).op}`;
  const limit = nextQueryLimitMs(queryMaxTimeMs(), name);
  if (limit === null) throw budgetExhaustedError(query.model?.collection?.name, name);
  if (query.getOptions().maxTimeMS === undefined) query.maxTimeMS(limit);
}

export function applyAggregateTimeLimit(aggregate: Aggregate<unknown>): void {
  const name = `${aggregate.model()?.collection?.name}.aggregate`;
  const limit = nextQueryLimitMs(queryMaxTimeMs(), name);
  if (limit === null) throw budgetExhaustedError(aggregate.model()?.collection?.name, name);
  if (aggregate.options.maxTimeMS === undefined) aggregate.option({ maxTimeMS: limit });
}

function budgetExhaustedError(collection: string | undefined, stage: string) {
  const err = new AppError(503, "The service is busy right now, try again in a moment.");
  Object.assign(err, {
    details: { reason: "request budget", collection, refusedQuery: stage, ...budgetReport() },
  });
  return err;
}

/** The server's "operation exceeded time limit" error (code 50, MaxTimeMSExpired). */
export function isQueryTimeout(error: unknown): boolean {
  const e = error as { code?: number; codeName?: string } | null;
  return e?.code === 50 || e?.codeName === "MaxTimeMSExpired";
}

/** The 503 sent instead; the collection and operation stay in the server log only. */
export function queryTimeoutError(collection: string | undefined, operation: string | undefined) {
  const err = new AppError(503, "The service is busy right now, try again in a moment.");
  Object.assign(err, { details: { reason: "query time limit", collection, operation } });
  return err;
}

export function queryTimeLimit(schema: Schema): void {
  schema.pre([...QUERY_OPS], function () {
    applyQueryTimeLimit(this as Query<unknown, unknown>);
  });
  schema.pre("aggregate", function () {
    applyAggregateTimeLimit(this);
  });
  schema.post(
    [...QUERY_OPS],
    function (error: unknown, _res: unknown, next: (err?: Error) => void) {
      const query = this as Query<unknown, unknown>;
      next(
        isQueryTimeout(error)
          ? queryTimeoutError(
              query.model?.collection?.name,
              // Set at run time by Mongoose; not part of the public Query type.
              (query as unknown as { op?: string }).op,
            )
          : (error as Error),
      );
    },
  );
  schema.post("aggregate", function (error: unknown, _res: unknown, next: (err?: Error) => void) {
    next(
      isQueryTimeout(error)
        ? queryTimeoutError(this.model()?.collection?.name, "aggregate")
        : (error as Error),
    );
  });
}

mongoose.plugin(queryTimeLimit);
