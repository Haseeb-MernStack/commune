import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lightWrite } from "../config/lightWrite.js";
import { QuotaLog } from "../models/QuotaLog.js";
import { consumeQuota } from "../services/quota.js";

afterEach(() => vi.restoreAllMocks());

/** A call, with or without a type argument: lightWrite() or lightWrite<T>(). */
const USE = /lightWrite(<[^>]*>)?\(/;
const USE_ALL = /lightWrite(<[^>]*>)?\(/g;
const SRC = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "tests" ? [] : sourceFiles(full);
    return full.endsWith(".ts") ? [full] : [];
  });
}

describe("lightWrite", () => {
  it("asks for an acknowledgement from the primary only", () => {
    expect(lightWrite()).toEqual({ writeConcern: { w: 1 } });
  });

  it("is used by the quota log insert", async () => {
    const insert = vi.spyOn(QuotaLog, "insertMany").mockResolvedValue([] as never);
    vi.spyOn(QuotaLog, "countDocuments").mockResolvedValue(1 as never);
    await consumeQuota([{ bucket: "x", subject: "S", windows: [{ limit: 5, windowMs: 1000 }] }]);
    expect(insert).toHaveBeenCalledWith(expect.any(Array), { writeConcern: { w: 1 } });
  });

  it("is used only by the writes listed in docs/DATABASE.md", () => {
    const users = sourceFiles(SRC)
      .filter((f) => !f.endsWith("config/lightWrite.ts"))
      .filter((f) => readFileSync(f, "utf8").match(USE))
      .map((f) => relative(SRC, f).split("\\").join("/"))
      .sort();
    // Payments, accounts, posts, messages and moderation are deliberately absent from this list.
    expect(users).toEqual([
      "controllers/monitorController.ts",
      "controllers/postController.ts",
      "services/errorTracker.ts",
      "services/quota.ts",
      "services/securityEvents.ts",
    ]);
  });

  it("is used once in each listed file, so no other write in it is lightened", () => {
    const count = (file: string) =>
      (readFileSync(join(SRC, file), "utf8").match(USE_ALL) ?? []).length;
    expect(count("services/quota.ts")).toBe(1);
    expect(count("controllers/postController.ts")).toBe(1);
    expect(count("controllers/monitorController.ts")).toBe(1);
    expect(count("services/errorTracker.ts")).toBe(1);
    expect(count("services/securityEvents.ts")).toBe(1);
  });
});
