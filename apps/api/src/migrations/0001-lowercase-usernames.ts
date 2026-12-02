import type { Db } from "./runner.js";

const notLowercase = { $expr: { $ne: ["$username", { $toLower: "$username" }] } };

/**
 * Makes every saved username lowercase.
 *
 * Safe to run more than once, and safe on a live database:
 * - Usernames were already unique ignoring case (see the index in models/User.ts), so lowering
 *   them can never create a duplicate.
 * - Only accounts that are not lowercase yet are touched, in one update on the server.
 */
export async function up(db: Db): Promise<void> {
  await db
    .collection("users")
    .updateMany(notLowercase, [{ $set: { username: { $toLower: "$username" } } }]);
}
