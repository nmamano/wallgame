import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { continueDeletion } from "../account-deletion";
import { kindeClient, sessionManager } from "../kinde";
import { deletedLoginOf, getUserMiddleware, whoIs } from "../who-is";
import { ensureUserExists, getUserIdFromKinde } from "../db/user-helpers";
import { linkGuestGamesToNewAccount } from "../db/guest-games";
import {
  linkGuestGamesSchema,
  type LinkGuestGamesResponse,
  type MeResponse,
} from "../../shared/contracts/user";
import { formatFields } from "../log-line";
import { isSiteOrigin } from "../ws-origin";
import {
  clearSignedIn,
  markSignedIn,
  rememberReturnPath,
  SIGN_IN_PAGE,
  signInFailureReason,
  takeReturnPath,
} from "./auth-return";

// Largely based on:
// https://docs.kinde.com/developer-tools/sdks/backend/typescript-sdk/
// and
// https://github.com/meech-ward/Bun-Hono-React-Expense-Tracker/blob/main/server/routes/auth.ts
export const authRoute = new Hono()
  .get("/login", async (c) => {
    rememberReturnPath(c);
    const loginUrl = await kindeClient.login(sessionManager(c));
    return c.redirect(loginUrl.toString());
  })
  .get("/register", async (c) => {
    rememberReturnPath(c);
    const registerUrl = await kindeClient.register(sessionManager(c));
    return c.redirect(registerUrl.toString());
  })
  .get("/callback", async (c) => {
    // Gets called every time the user logs in or registers.
    const url = new URL(c.req.url);
    const fresh = sessionManager(c);
    try {
      await kindeClient.handleRedirectToApp(fresh, url);
    } catch (error) {
      // They came back to an old address, or Kinde refused the sign-in or did
      // not answer. A cancel at Google does not come here: Kinde shows a page
      // of its own (tested 2026-12-29). No database call is in here: its
      // faults stay below.
      console.error(
        `[auth] sign-in not finished ${formatFields({ reason: signInFailureReason(error) })}`,
      );
      return c.redirect(SIGN_IN_PAGE);
    }

    // Kinde may still have the login of a deleted account, when it did not
    // answer our call to delete it. No account and no sign-in for it.
    const deletedLogin = await deletedLoginOf(fresh).catch((error: unknown) => {
      // whoIs asks again on each request, so a fault here lets nobody in.
      console.error("[auth] could not read the login in the callback", error);
      return null;
    });
    if (deletedLogin) {
      await fresh.destroySession();
      // Without await: the page must not wait for Kinde.
      void continueDeletion(deletedLogin).catch((error: unknown) =>
        console.error("[account-deletion] not continued at sign-in", error),
      );
      return c.redirect("/profile?deleted=wait");
    }

    // Ensure user exists in our database
    // Note: getUserProfile might return null immediately after handleRedirectToApp
    // due to timing issues. We'll create the user lazily when they first access
    // a protected endpoint (see settings.ts for fallback logic).
    const manager = sessionManager(c);
    const isAuthenticated = await kindeClient.isAuthenticated(manager);
    if (isAuthenticated) {
      try {
        // Try to get user profile, but don't fail if it's null (timing issue)
        const kindeUser = await kindeClient.getUserProfile(manager);
        if (kindeUser?.id) {
          await ensureUserExists(kindeUser);
        } else {
          // User profile not available yet - this is OK, we'll create them
          // lazily when they first access a protected endpoint
          console.log(
            "User profile not available in callback (will be created on first access)",
          );
        }
      } catch (error) {
        // Log error but don't fail the callback - user can still log in
        // The user will be created automatically when they first access settings
        console.error("Error ensuring user exists in callback:", error);
      }
    }

    // The page sends its anonymous id once; the server links only to a new
    // account (task B).
    markSignedIn(c);
    // Back to the page the player left (task B), else home.
    return c.redirect(takeReturnPath(c));
  })
  // POST only: the Kinde cookies are SameSite=Lax, so a GET would let any
  // same-origin <img> or a cross-site link log the viewer out. A browser always
  // sends Origin on a cross-site POST, so a missing Origin is not a browser.
  .post("/logout", async (c) => {
    if (!isSiteOrigin(c.req.header("origin"))) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const logoutUrl = await kindeClient.logout(sessionManager(c));
    // 303: the browser follows with a GET to Kinde, which returns to the site.
    return c.redirect(logoutUrl.toString(), 303);
  })
  // After a sign-in, the page sends this browser's anonymous id once, and its
  // guest games move to the account if the account is new (task B). The
  // server decides that on the account row (linkGuestGamesToNewAccount), not
  // on a cookie: a log-in to an existing account keeps its history as it was.
  //
  // The anonymous id is the secret. What keeps another guest's games safe is
  // that their id (a random UUID) never leaves their browser: never send it
  // out in a response, a link or a log.
  .post(
    "/me/guest-games",
    getUserMiddleware,
    zValidator("json", linkGuestGamesSchema),
    async (c) => {
      if (!isSiteOrigin(c.req.header("origin"))) {
        return c.json({ error: "Forbidden" }, 403);
      }
      clearSignedIn(c);
      const userId = await getUserIdFromKinde(c);
      const { anonymousId } = c.req.valid("json");
      const result = await linkGuestGamesToNewAccount(userId, anonymousId);
      console.info("[auth] guest games link after sign-in", {
        userId,
        ...result,
      });
      return c.json<LinkGuestGamesResponse>({
        linked: result.linked,
        newAccount: result.outcome === "linked",
      });
    },
  )
  .get("/me", async (c) => {
    // Not getUserMiddleware: a guest is a good answer here, not a 401.
    const who = await whoIs(c);
    if (who.kind === "rejected") return c.json({ error: "Unauthorized" }, 401);
    return c.json<MeResponse>({ user: who.kind === "user" ? who.user : null });
    // Let unexpected errors propagate - Hono will return 500 and log them
  });
