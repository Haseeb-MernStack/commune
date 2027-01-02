import { monitorEventLoopDelay } from "node:perf_hooks";
import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import {
  SCRYPT_COST,
  dummyHash,
  hashPassword,
  needsRehash,
  verifyPassword,
} from "../utils/password.js";

describe("hashPassword and verifyPassword", () => {
  it("makes a scrypt hash with the current cost that verifies", async () => {
    const hash = await hashPassword("correct-horse-battery");
    expect(hash).toMatch(
      new RegExp(`^\\$scrypt\\$ln=${SCRYPT_COST.logN},r=${SCRYPT_COST.r},p=${SCRYPT_COST.p}\\$`),
    );
    expect(hash).not.toContain("correct-horse");
    expect(await verifyPassword("correct-horse-battery", hash)).toBe(true);
    expect(needsRehash(hash)).toBe(false);
  });

  it("fails for a wrong password", async () => {
    const hash = await hashPassword("correct-horse-battery");
    expect(await verifyPassword("correct-horse-batter", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("salts every hash, so equal passwords give different hashes", async () => {
    const [a, b] = await Promise.all([
      hashPassword("same-password"),
      hashPassword("same-password"),
    ]);
    expect(a).not.toBe(b);
  });

  it("verifies hashes made before this module (bcrypt $2a$ and $2b$) and asks to replace them", async () => {
    const old = bcrypt.hashSync("legacy-password", 4);
    expect(old).toMatch(/^\$2[ab]\$/);
    expect(await verifyPassword("legacy-password", old)).toBe(true);
    expect(await verifyPassword("other-password", old)).toBe(false);
    expect(needsRehash(old)).toBe(true);
    expect(await verifyPassword("legacy-password", old.replace("$2a$", "$2b$"))).toBe(true);
  });

  it("asks to replace a scrypt hash made with a different cost", async () => {
    const hash = await hashPassword("x-password-1");
    expect(needsRehash(hash.replace(`ln=${SCRYPT_COST.logN}`, "ln=14"))).toBe(true);
  });

  it("treats anything else as a wrong password, never as an error", async () => {
    for (const junk of [
      "",
      "plain-text",
      "$scrypt$",
      "$scrypt$ln=16,r=8,p=2$AAAA$BBBB",
      "$scrypt$ln=99,r=8,p=2$AAAAAAAAAAAAAAAAAAAAAA$" + "A".repeat(86),
      "$2a$not-a-real-hash",
      "$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA",
    ]) {
      expect(await verifyPassword("anything", junk), junk).toBe(false);
    }
    expect(needsRehash("")).toBe(true);
  });

  it("refuses absurdly long passwords instead of hashing them", async () => {
    const huge = "a".repeat(5000);
    await expect(hashPassword(huge)).rejects.toThrow();
    expect(await verifyPassword(huge, await dummyHash())).toBe(false);
  });

  it("gives the same dummy hash each time, so unknown emails cost one hash like a wrong password", async () => {
    expect(await dummyHash()).toBe(await dummyHash());
  });
});

describe("event loop", () => {
  it("keeps serving while passwords are hashed (no long stall)", async () => {
    const histogram = monitorEventLoopDelay({ resolution: 5 });
    histogram.enable();
    // A burst of sign-ins at once.
    await Promise.all(Array.from({ length: 4 }, (_, i) => hashPassword(`burst-password-${i}`)));
    histogram.disable();
    // Hashing takes hundreds of milliseconds each. If it ran on the main thread, the loop would
    // stall for about that long; on the thread pool the longest stall stays far below it.
    const longestStallMs = histogram.max / 1e6;
    expect(longestStallMs).toBeLessThan(200);
  });
});
