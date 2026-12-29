/** /api/account: what a player does with the whole account. */
import { Hono } from "hono";
import type { DeleteAccountResponse } from "../../shared/contracts/account";
import { deleteAccount, NothingDeletedError } from "../account-deletion";
import { sessionManager } from "../kinde";
import { canDeleteAtKinde } from "../kinde-deletion";
import { bringsOwnLogin, getUserMiddleware } from "../who-is";
import { isSiteOrigin } from "../ws-origin";

export const accountRoute = new Hono()
  // POST, as the phone app's pages may not send DELETE (server/app-origins.ts).
  .post("/delete", getUserMiddleware, async (c) => {
    // As for the log-out: a foreign site must not be able to do this with the
    // player's cookies. A browser never adds the app's own login by itself.
    if (!bringsOwnLogin(c) && !isSiteOrigin(c.req.header("origin"))) {
      return c.json({ error: "Forbidden" }, 403);
    }
    // Before anything is written: without the key, no deletion could finish.
    if (!canDeleteAtKinde()) {
      console.error("[account-deletion] no key for deletions at Kinde");
      return c.json(
        { error: "Accounts cannot be deleted right now. Please try later." },
        503,
      );
    }
    try {
      const status = await deleteAccount(c.get("user")!.id);
      await sessionManager(c).destroySession();
      return c.json<DeleteAccountResponse>({ status });
    } catch (error) {
      console.error("[account-deletion] not ordered", error);
      return c.json(
        {
          error:
            error instanceof NothingDeletedError
              ? "Nothing was deleted. Please try again."
              : "Something went wrong. Please look again in a few minutes.",
        },
        500,
      );
    }
  });
