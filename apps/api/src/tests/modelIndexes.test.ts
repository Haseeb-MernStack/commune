import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import mongoose, { Schema } from "mongoose";
import { beforeAll, describe, expect, it } from "vitest";

type Index = ReturnType<Schema["indexes"]>[number];

/**
 * Redundant indexes that are kept on purpose, exactly as redundantIndexes() reports them. Every
 * entry needs a reason, and has to go again once its index is gone.
 */
const ALLOWED: { report: string; reason: string }[] = [
  {
    report: 'Post: {"author":1} is covered by {"author":1,"_id":-1}',
    reason: "To be removed in #1115, together with a migration that drops it from the database",
  },
  {
    report: 'Post: {"community":1} is covered by {"community":1,"_id":-1}',
    reason: "To be removed in #1115, together with a migration that drops it from the database",
  },
];

/** The options without the name: a second name does not make it another index. */
const optionsOf = ([, options]: Index) => ({ ...options, name: undefined });

const identical = (a: Index, b: Index) =>
  isDeepStrictEqual(Object.entries(a[0]), Object.entries(b[0])) &&
  isDeepStrictEqual(optionsOf(a), optionsOf(b));

/** True when `b` answers every query that `a` answers, and `a` does nothing else. */
function covers(b: Index, a: Index): boolean {
  // A unique index is also a rule, and a TTL index also deletes documents.
  if (a[1].unique || a[1].expireAfterSeconds !== undefined) return false;
  // A text, geo or hashed index does not answer ordinary queries on its first fields.
  if (![...Object.values(a[0]), ...Object.values(b[0])].every((v) => v === 1 || v === -1)) {
    return false;
  }
  // MongoDB does not use a hidden index for queries.
  if (b[1].hidden && !a[1].hidden) return false;
  // `b` has to hold the same documents, in the same order for text.
  if (b[1].sparse && !a[1].sparse) return false;
  if (!isDeepStrictEqual(a[1].partialFilterExpression, b[1].partialFilterExpression)) return false;
  if (!isDeepStrictEqual(a[1].collation, b[1].collation)) return false;
  const start = Object.entries(b[0]).slice(0, Object.keys(a[0]).length);
  return isDeepStrictEqual(start, Object.entries(a[0]));
}

/** One line for each index of a model that another of its indexes makes unnecessary. */
function redundantIndexes(model: string, schema: { indexes(): Index[] }): string[] {
  // Includes the ones declared on a field, such as `index: true` and `unique: true`.
  const indexes = schema.indexes();
  const show = (index: Index) => JSON.stringify(index[0]);
  return indexes.flatMap((a, i) =>
    indexes.slice(i + 1).flatMap((b) => {
      if (identical(a, b)) return [`${model}: ${show(a)} is declared twice`];
      if (covers(b, a)) return [`${model}: ${show(a)} is covered by ${show(b)}`];
      if (covers(a, b)) return [`${model}: ${show(b)} is covered by ${show(a)}`];
      return [];
    }),
  );
}

describe("model indexes", () => {
  const MODELS = fileURLToPath(new URL("../models", import.meta.url));
  const files = readdirSync(MODELS).filter((name) => name.endsWith(".ts"));

  beforeAll(async () => {
    await Promise.all(files.map((name) => import(`../models/${name.slice(0, -3)}.ts`)));
  });

  it("has no index that another index of the same model already covers", () => {
    const names = mongoose.modelNames();
    expect(names.length).toBeGreaterThanOrEqual(files.length);

    const found = names.flatMap((name) => redundantIndexes(name, mongoose.model(name).schema));
    // An extra line here is a new redundant index: remove it, or allow it above with a reason.
    // A missing line is an allowed index that is gone: remove its entry above.
    expect(found.sort()).toEqual(ALLOWED.map((entry) => entry.report).sort());
  });

  it("gives a reason for every index it allows", () => {
    for (const { report, reason } of ALLOWED) expect(reason.trim(), report).not.toBe("");
  });
});

describe("redundantIndexes", () => {
  const check = (...indexes: Parameters<Schema["index"]>[]) => {
    const schema = new Schema({ a: String, b: String, c: String, at: Date });
    for (const index of indexes) schema.index(...index);
    return redundantIndexes("Sample", schema);
  };

  it("reports an inline index that starts a compound one, in either order", () => {
    const schema = new Schema({ a: { type: String, index: true }, b: String });
    schema.index({ a: 1, b: -1 });
    const report = ['Sample: {"a":1} is covered by {"a":1,"b":-1}'];
    expect(redundantIndexes("Sample", schema)).toEqual(report);
    expect(check([{ a: 1, b: -1 }], [{ a: 1 }])).toEqual(report);
  });

  it("reports a prefix of more than one field, and a unique index that covers another", () => {
    expect(check([{ a: 1, b: -1 }], [{ a: 1, b: -1, c: 1 }])).toHaveLength(1);
    expect(check([{ a: 1 }], [{ a: 1, b: 1 }, { unique: true }])).toHaveLength(1);
    expect(check([{ a: 1 }], [{ a: 1 }, { unique: true }])).toHaveLength(1);
  });

  it("reports the same index twice, once", () => {
    const report = ['Sample: {"a":1,"b":1} is declared twice'];
    expect(check([{ a: 1, b: 1 }], [{ a: 1, b: 1 }])).toEqual(report);
    const unique = [{ a: 1, b: 1 }, { unique: true }] as Parameters<Schema["index"]>;
    expect(check(unique, unique)).toEqual(report);
  });

  it("reports the same index under two names", () => {
    const report = ['Sample: {"at":1} is declared twice'];
    for (const options of [{ unique: true }, { expireAfterSeconds: 60 }]) {
      expect(
        check([{ at: 1 }, { ...options, name: "x" }], [{ at: 1 }, { ...options, name: "y" }]),
      ).toEqual(report);
    }
  });

  it("leaves other fields, another order and other directions alone", () => {
    expect(check([{ b: 1 }], [{ a: 1, b: 1 }])).toEqual([]);
    expect(check([{ a: 1, b: 1 }], [{ b: 1, a: 1, c: 1 }])).toEqual([]);
    expect(check([{ a: 1, b: 1 }], [{ a: 1, b: -1, c: 1 }])).toEqual([]);
  });

  it("leaves an index alone that does more than answer queries", () => {
    expect(check([{ a: 1 }, { unique: true }], [{ a: 1, b: 1 }])).toEqual([]);
    expect(check([{ at: 1 }, { expireAfterSeconds: 60 }], [{ at: 1, a: 1 }])).toEqual([]);
  });

  it("leaves an index alone when the longer one cannot answer the same queries", () => {
    expect(check([{ a: 1 }], [{ a: 1, b: 1 }, { sparse: true }])).toEqual([]);
    expect(check([{ a: 1 }], [{ a: 1, b: 1 }, { hidden: true }])).toEqual([]);
    expect(check([{ a: 1 }], [{ a: 1, b: 1 }, { partialFilterExpression: { b: "x" } }])).toEqual(
      [],
    );
    expect(
      check([{ a: 1 }], [{ a: 1, b: 1 }, { collation: { locale: "en", strength: 2 } }]),
    ).toEqual([]);
    expect(check([{ a: 1 }], [{ a: 1, b: "text" }])).toEqual([]);
  });
});
