import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { kindeClient, sessionManager } from "../kinde";
import { getUserMiddleware, whoIs } from "../who-is";
import { ensureUserExists, getUserIdFromKinde } from "../db/user-helpers";
import { linkGuestGamesToNewAccount } from "../db/guest-games";
import {
  linkGuestGamesSchema,
  type LinkGuestGamesResponse,
  type MeResponse,
} from "../../shared/contracts/user";
import { formatFields } from "../log-line";
import { createWsOriginCheck } from "../ws-origin";
import {
  clearSignedIn,
  markSignedIn,
  rememberReturnPath,
  SIGN_IN_PAGE,
  signInFailureReason,
  takeReturnPath,
} from "./auth-return";

// Logout clears the session, so another site must not be able to trigger it.
// The site's own pages are exactly the origins its game socket accepts, so
// ADDITIONAL_WS_ORIGINS also controls which origins can log out.
//
// This relies on the browser sending the site's real Origin on a same-origin
// form POST. It does under the default Referrer-Policy; under
// "Referrer-Policy: no-referrer" (set by the app, Caddy or Cloudflare) the
// browser sends "Origin: null" instead, and every logout would get a 403.
const isAllowedOrigin = createWsOriginCheck(
  process.env.NODE_ENV,
  process.env.ADDITIONAL_WS_ORIGINS,
);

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
    try {
      await kindeClient.handleRedirectToApp(sessionManager(c), url);
    } catch (error) {
      // They cancelled at Google, came back to an old address, or Kinde did
      // not answer. No database call is in here: its faults stay below.
      console.error(
        `[auth] sign-in not finished ${formatFields({ reason: signInFailureReason(error) })}`,
      );
      return c.redirect(SIGN_IN_PAGE);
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
    if (!isAllowedOrigin(c.req.header("origin"))) {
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
      if (!isAllowedOrigin(c.req.header("origin"))) {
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
