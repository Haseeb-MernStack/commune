#!/usr/bin/env node
// Checks the local development setup and tells you how to fix what is wrong.
// Run it with: npm run doctor
// It uses only Node.js built-ins, so it works before `npm install`.
// It never prints secret values: only variable names and host names are shown.
// Exit code: 0 when every check passes, 1 when anything fails.

import { resolveSrv } from "node:dns/promises";
import { promises as fs } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env");
const envExamplePath = path.join(root, ".env.example");
// The API port the app listens on (apps/api/src/config/env.ts: PORT defaults to 4000).
const apiPortDefault = 4000;
// The web dev server port (apps/web/vite.config.ts: server.port).
const webPort = 5173;
// Variables the API refuses to start without (apps/api/src/config/env.ts).
const requiredVars = ["MONGODB_URI", "JWT_ACCESS_SECRET", "CLIENT_ORIGIN"];
const mongoTimeoutMs = 3000;

const print = (line = "") => process.stdout.write(`${line}\n`);

let failures = 0;

function report(name, ok, detail, fix) {
  if (!ok) failures += 1;
  print(`${ok ? "✓" : "✗"} ${name}: ${detail}`);
  if (!ok && fix) print(`  Fix: ${fix}`);
}

function parseEnv(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

async function readFileIfExists(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

function tcpConnect(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.end();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function mongoAnswers(uri) {
  let url;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol === "mongodb+srv:") {
    try {
      const records = await resolveSrv(`_mongodb._tcp.${url.hostname}`);
      if (records.length === 0) return false;
      return tcpConnect(records[0].name, records[0].port, mongoTimeoutMs);
    } catch {
      return false;
    }
  }
  if (url.protocol !== "mongodb:") return false;
  return tcpConnect(url.hostname, Number(url.port) || 27017, mongoTimeoutMs);
}

function mongoTarget(uri) {
  const match = uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@]+@)?([^/:?]+)(?::(\d+))?/);
  if (!match) return "the configured host";
  return match[2] ? `${match[1]}:${match[2]}` : match[1];
}

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (error) => resolve(error.code ?? "unknown error"));
    server.once("listening", () => {
      server.close(() => resolve(null));
    });
    server.listen(port);
  });
}

function validPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

async function main() {
  print("Checking your local setup...");

  // 1. Node version against .nvmrc.
  const nvmrc = await readFileIfExists(path.join(root, ".nvmrc"));
  if (nvmrc === null) {
    report("Node version", false, ".nvmrc is missing", "Restore .nvmrc from the repository.");
  } else {
    const wanted = Number.parseInt(nvmrc.trim().replace(/^v/, ""), 10);
    const running = Number.parseInt(process.version.replace(/^v/, ""), 10);
    if (Number.isNaN(wanted)) {
      report(
        "Node version",
        false,
        `.nvmrc is unreadable: ${nvmrc.trim()}`,
        "Set .nvmrc to a major version such as 22.",
      );
    } else if (running >= wanted) {
      report("Node version", true, `Node ${process.version} (needs ${wanted} or newer)`);
    } else {
      report(
        "Node version",
        false,
        `Node ${process.version} is older than the ${wanted} in .nvmrc`,
        `Install Node ${wanted} (for example: nvm install ${wanted} && nvm use ${wanted}).`,
      );
    }
  }

  // 2. .env exists. The API and the realtime service read the repo-root .env
  // (apps/api/src/config/env.ts), so that is the file this checks.
  const envText = await readFileIfExists(envPath);
  const env = envText === null ? {} : parseEnv(envText);
  if (envText === null) {
    report(
      ".env file",
      false,
      ".env is missing",
      "Copy .env.example to .env and fill in the values.",
    );
  } else {
    report(".env file", true, ".env exists");
  }

  // 3. Required variables from .env.example are set.
  const exampleText = await readFileIfExists(envExamplePath);
  const example = exampleText === null ? {} : parseEnv(exampleText);
  if (envText === null) {
    report(
      "Required variables",
      false,
      "cannot check without .env",
      "Copy .env.example to .env first.",
    );
  } else {
    const missing = requiredVars.filter((name) => !env[name]);
    if (missing.length > 0) {
      report(
        "Required variables",
        false,
        `missing: ${missing.join(", ")}`,
        "Set each one in .env (see .env.example for the values to copy).",
      );
    } else if (env.JWT_ACCESS_SECRET === example.JWT_ACCESS_SECRET) {
      report(
        "Required variables",
        false,
        "JWT_ACCESS_SECRET is still the placeholder from .env.example",
        "Generate a real secret (see the command in .env.example).",
      );
    } else if (env.JWT_ACCESS_SECRET.length < 32) {
      report(
        "Required variables",
        false,
        "JWT_ACCESS_SECRET is shorter than 32 characters",
        "Generate a secret of at least 32 characters (see .env.example).",
      );
    } else {
      report(
        "Required variables",
        true,
        "MONGODB_URI, JWT_ACCESS_SECRET and CLIENT_ORIGIN are set",
      );
    }
  }

  // 4. MongoDB answers on the configured URI.
  if (!env.MONGODB_URI) {
    report(
      "MongoDB",
      false,
      "MONGODB_URI is not set",
      "Set MONGODB_URI in .env (see .env.example).",
    );
  } else if (await mongoAnswers(env.MONGODB_URI)) {
    report("MongoDB", true, "MongoDB answers on the configured URI");
  } else {
    report(
      "MongoDB",
      false,
      `nothing answers at ${mongoTarget(env.MONGODB_URI)}`,
      "Start MongoDB (docker compose up -d mongo) or fix MONGODB_URI in .env.",
    );
  }

  // 5. The API and web ports are free.
  const apiPort = env.PORT ? Number.parseInt(env.PORT, 10) : apiPortDefault;
  if (!validPort(apiPort)) {
    report(
      "API port",
      false,
      `PORT is not a valid port: ${env.PORT}`,
      "Set PORT to a number between 1 and 65535 in .env (4000 is the default).",
    );
  } else {
    const apiError = await portFree(apiPort);
    if (apiError === null) {
      report("API port", true, `port ${apiPort} is free`);
    } else if (apiError === "EADDRINUSE") {
      report(
        "API port",
        false,
        `port ${apiPort} is already in use`,
        "Stop the process using that port, or set a different PORT in .env.",
      );
    } else {
      report(
        "API port",
        false,
        `port ${apiPort} cannot be used (${apiError})`,
        "Set a different PORT in .env.",
      );
    }
  }
  const webError = await portFree(webPort);
  if (webError === null) {
    report("Web port", true, `port ${webPort} is free`);
  } else if (webError === "EADDRINUSE") {
    report(
      "Web port",
      false,
      `port ${webPort} is already in use`,
      "Stop the other dev server using that port.",
    );
  } else {
    report("Web port", false, `port ${webPort} cannot be used (${webError})`);
  }
}

await main();

print("");
if (failures === 0) {
  print("All checks passed. Run npm run dev to start the app.");
} else {
  print(`${failures} check(s) failed. Fix the items above, then run npm run doctor again.`);
}
process.exitCode = failures === 0 ? 0 : 1;
