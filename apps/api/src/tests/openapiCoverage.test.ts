import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { router } from "../routes/index.js";

/**
 * Keeps docs/openapi.yaml and the Express routes in step: a route added without documenting it,
 * or a documented route that no longer exists, fails here with the list of what to fix.
 */

const SPEC_PATH = fileURLToPath(new URL("../../../../docs/openapi.yaml", import.meta.url));
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/** Routes the reference leaves out on purpose: server-to-server and browser-report endpoints. */
const UNDOCUMENTED = new Set([
  "GET /internal/conversations/{id}/participants",
  "POST /client-errors",
  "POST /csp-report",
  "POST /vitals/slow-interactions",
]);

interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean> };
}

/** `METHOD /path` for every route, with `:id` written `{id}` as in the spec. */
function routesOf(stack: Layer[], prefix = ""): string[] {
  const out: string[] = [];
  for (const layer of stack) {
    if (!layer.route) continue;
    const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
    for (const path of paths) {
      if (!path.startsWith(prefix)) continue;
      const spec = path.slice(prefix.length).replace(/:(\w+)/g, "{$1}");
      for (const method of METHODS) {
        if (layer.route.methods[method]) out.push(`${method.toUpperCase()} ${spec}`);
      }
    }
  }
  return out;
}

/**
 * `METHOD /path` for every operation in the spec. Only the `paths` section matters, and its
 * layout is fixed (a path at two spaces, its methods at four), so a full YAML parser is not needed.
 */
function documentedOperations(yaml: string): string[] {
  const out: string[] = [];
  let inPaths = false;
  let path: string | null = null;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPaths = line.startsWith("paths:");
      path = null;
      continue;
    }
    if (!inPaths) continue;
    const pathMatch = /^ {2}(\/\S*):\s*$/.exec(line);
    if (pathMatch) {
      path = pathMatch[1]!;
      continue;
    }
    const methodMatch = /^ {4}(get|post|put|patch|delete):\s*$/.exec(line);
    if (methodMatch && path) out.push(`${methodMatch[1]!.toUpperCase()} ${path}`);
  }
  return out;
}

function apiRoutes(): string[] {
  const app = createApp() as Express & { _router: { stack: Layer[] } };
  // The API router is mounted at /api; a few routes (the payment webhook) sit on the app itself.
  return [...routesOf(router.stack as unknown as Layer[]), ...routesOf(app._router.stack, "/api")];
}

describe("docs/openapi.yaml covers the API (#528)", () => {
  const routes = new Set(apiRoutes());
  const documented = new Set(documentedOperations(readFileSync(SPEC_PATH, "utf8")));

  it("reads both sides", () => {
    expect(routes.size).toBeGreaterThan(50);
    expect(documented.size).toBeGreaterThan(50);
  });

  it("documents every route", () => {
    const missing = [...routes].filter((r) => !documented.has(r) && !UNDOCUMENTED.has(r)).sort();
    expect(
      missing,
      `These routes are not in docs/openapi.yaml. Document them there, or add them to ` +
        `UNDOCUMENTED in apps/api/src/tests/openapiCoverage.test.ts if they are left out on purpose:\n` +
        missing.join("\n"),
    ).toEqual([]);
  });

  it("documents only routes that exist", () => {
    const stale = [...documented].filter((d) => !routes.has(d)).sort();
    expect(
      stale,
      `These operations are in docs/openapi.yaml but no route serves them. Remove or fix them ` +
        `in docs/openapi.yaml (paths are written without /api and with {param}):\n` +
        stale.join("\n"),
    ).toEqual([]);
  });

  it("keeps the list of intentional gaps honest", () => {
    const gone = [...UNDOCUMENTED].filter((r) => !routes.has(r) || documented.has(r));
    expect(gone, `Remove these from UNDOCUMENTED: ${gone.join(", ")}`).toEqual([]);
  });

  it("would catch a route added without docs, and docs for a route that does not exist", () => {
    const withFakeRoute = new Set([...routes, "GET /made-up-route"]);
    expect([...withFakeRoute].filter((r) => !documented.has(r) && !UNDOCUMENTED.has(r))).toEqual([
      "GET /made-up-route",
    ]);
    const fakeSpec = documentedOperations("paths:\n  /made-up-path:\n    get:\n      summary: x\n");
    expect(fakeSpec.filter((d) => !routes.has(d))).toEqual(["GET /made-up-path"]);
  });
});
