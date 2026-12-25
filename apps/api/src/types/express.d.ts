import type { Types } from "mongoose";
import type { AccountSnapshot } from "../services/accountCache.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      /** How the request signed in: a session access token, or a personal access token. */
      authKind?: "session" | "token";
      /** Set for personal access tokens: what the token may do. */
      tokenScopes?: readonly string[];
      userRole?: "user" | "admin";
      /** Set by requireActive / requirePlus: the signed-in account, loaded once per request. */
      account?: AccountSnapshot;
      /** Per-request cached hidden/blocked author IDs populated by `blockService`. */
      blockCache?: Map<string, Promise<Types.ObjectId[]>>;
    }
  }
}

export {};
