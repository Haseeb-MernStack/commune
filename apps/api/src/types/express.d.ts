import type { AccountSnapshot } from "../services/accountCache.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      userRole?: "user" | "admin";
      /** Set by requireActive / requirePlus: the signed-in account, loaded once per request. */
      account?: AccountSnapshot;
    }
  }
}

export {};
