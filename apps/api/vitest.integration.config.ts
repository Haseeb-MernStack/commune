import { defineConfig } from "vitest/config";

// Tests that need a real MongoDB (see docs/TESTING.md). They are not part of `npm test`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/integration/**/*.integration.ts"],
    testTimeout: 60_000,
  },
});
