import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EMAIL_DAILY_LIMIT_DEFAULT } from "../config/env.js";
import { CHECKOUT_QUOTA, POST_EDIT_QUOTA, UPLOAD_QUOTA } from "../routes/index.js";
import { AVATAR_CHANGES_PER_DAY } from "../services/avatarService.js";
import { MAIL_LIMITS } from "../services/mailQuota.js";
import { DAY, HOUR, type Window } from "../services/quota.js";

/**
 * Keeps the "What is limited" table in docs/LIMITS.md in agreement with the
 * constants the API actually enforces, so a limit cannot change without the
 * document changing too.
 */
const DOC_PATH = fileURLToPath(new URL("../../../../docs/LIMITS.md", import.meta.url));

interface DocRow {
  line: number;
  what: string;
  per: string;
  limit: string;
}

const parseRows = (doc: string): DocRow[] => {
  const rows: DocRow[] = [];
  doc.split("\n").forEach((text, index) => {
    if (!text.startsWith("| ") || text.startsWith("| What ") || text.startsWith("| ---")) return;
    const cells = text
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length !== 3) return;
    rows.push({
      line: index + 1,
      what: cells[0] ?? "",
      per: cells[1] ?? "",
      limit: cells[2] ?? "",
    });
  });
  return rows;
};

const rows = parseRows(readFileSync(DOC_PATH, "utf8"));

const rowFor = (what: string, per: string): DocRow => {
  const row = rows.find((r) => r.what === what && r.per === per);
  if (!row) {
    throw new Error(`docs/LIMITS.md is missing the "${what}" / "${per}" row; add it to the table.`);
  }
  return row;
};

/** Reads "3 an hour, 6 a day" / "3 in any 24 hours" into quota windows. */
const parseWindows = (row: DocRow): Window[] =>
  [...row.limit.matchAll(/(\d+)\s+(an hour|a day|in any 24 hours)/g)].map(([, count, unit]) => ({
    limit: Number(count),
    windowMs: unit === "an hour" ? HOUR : DAY,
  }));

const formatWindows = (windows: Window[]): string =>
  windows.map((w) => `${w.limit} ${w.windowMs === HOUR ? "an hour" : "a day"}`).join(", ");

const assertWindows = (what: string, per: string, expected: Window[]): void => {
  const row = rowFor(what, per);
  const actual = parseWindows(row);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `docs/LIMITS.md line ${row.line} ("${what}" / "${per}") disagrees with the code. ` +
        `Update that line to "${formatWindows(expected)}".`,
    );
  }
};

describe("docs/LIMITS.md matches the enforced limits", () => {
  it("parses the limits table", () => {
    expect(rows.length).toBeGreaterThanOrEqual(5);
  });

  it("matches the mail limits", () => {
    assertWindows("Verification or reset email", "email address", MAIL_LIMITS.perAddress);
    assertWindows("Verification or reset email", "visitor (IP)", MAIL_LIMITS.perIp);
    assertWindows("Contact form", "visitor (IP)", MAIL_LIMITS.contactPerIp);
    assertWindows("Contact form", "whole site", MAIL_LIMITS.contactAll);
    assertWindows("Error alert emails to the owner", "whole site", MAIL_LIMITS.alerts);
  });

  it("matches the documented default for the site-wide email cap", () => {
    const row = rowFor("All verification and reset emails", "whole site");
    const documented = Number(/\(default (\d+)\)/.exec(row.limit)?.[1]);
    expect(
      documented,
      `docs/LIMITS.md line ${row.line} should state "(default ${EMAIL_DAILY_LIMIT_DEFAULT})".`,
    ).toBe(EMAIL_DAILY_LIMIT_DEFAULT);
    expect(row.limit).toContain("EMAIL_DAILY_LIMIT");
  });

  it("matches the per-account quotas in the routes and avatar service", () => {
    assertWindows("Image uploads (Cloudinary)", "account", UPLOAD_QUOTA);
    assertWindows("Profile photo change or removal", "account", [
      { limit: AVATAR_CHANGES_PER_DAY, windowMs: DAY },
    ]);
    assertWindows("Editing posts", "account", POST_EDIT_QUOTA);
    assertWindows("Checkout and billing portal (Lemon Squeezy)", "account", CHECKOUT_QUOTA);
  });
});
