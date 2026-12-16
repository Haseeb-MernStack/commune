// Turns the Lighthouse CI output in .lighthouseci/ into a Markdown table for the job summary.
// Usage: node apps/web/scripts/lighthouse-summary.mjs >> "$GITHUB_STEP_SUMMARY"
import { existsSync, readFileSync } from "node:fs";

const dir = new URL("../../../.lighthouseci/", import.meta.url);
const read = (name) => {
  const file = new URL(name, dir);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};

const manifest = read("manifest.json");
if (!manifest) {
  console.log("## Lighthouse\n\nNo results were produced. Open the job log to see why.");
  process.exit(0);
}

const path = (url) => new URL(url).pathname;
const lines = ["## Lighthouse (mobile, median of 3 runs)", ""];
lines.push(
  "| Page | Score | LCP | CLS | TBT | JavaScript |",
  "| --- | --- | --- | --- | --- | --- |",
);

const byUrl = new Map();
for (const run of manifest) {
  const report = JSON.parse(
    readFileSync(
      new URL(
        `../../../${run.jsonPath.replace(/^.*\.lighthouseci/, ".lighthouseci")}`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const list = byUrl.get(run.url) ?? [];
  list.push(report);
  byUrl.set(run.url, list);
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
for (const [url, reports] of byUrl) {
  const pick = (audit) => median(reports.map((r) => r.audits[audit]?.numericValue ?? 0));
  const score = median(reports.map((r) => (r.categories.performance?.score ?? 0) * 100));
  lines.push(
    `| \`${path(url)}\` | ${Math.round(score)} | ${(pick("largest-contentful-paint") / 1000).toFixed(1)} s | ${pick("cumulative-layout-shift").toFixed(3)} | ${Math.round(pick("total-blocking-time"))} ms | ${Math.round(reports.map((r) => r.audits["resource-summary"]?.details?.items?.find((i) => i.resourceType === "script")?.transferSize ?? 0).sort((a, b) => a - b)[Math.floor(reports.length / 2)] / 1024)} KB |`,
  );
}

const results = read("assertion-results.json") ?? [];
lines.push("");
if (results.length === 0) {
  lines.push("All budgets passed.");
} else {
  lines.push("### Budgets that were not met", "");
  for (const r of results) {
    lines.push(
      `- \`${path(r.url)}\`: **${r.auditTitle ?? r.auditId}** was ${Math.round(r.actual * 1000) / 1000}, the limit is ${r.expected}.`,
    );
  }
  lines.push("", "See `docs/PERFORMANCE.md` for how to read this and what to change.");
}
console.log(lines.join("\n"));
