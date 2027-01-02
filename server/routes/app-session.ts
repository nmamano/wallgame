/** /api/app: the phone app's own sign-in (server/app-sessions.ts). */
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  appSessionRequestSchema,
  type AppSessionRefusal,
  type AppSessionResponse,
  type TicketResponse,
} from "../../shared/contracts/app-session";
import { startAppLogin, takeCode } from "../app-login";
import { createAppSession, createTicket, endAppSession } from "../app-sessions";
import { ensureUserExists } from "../db/user-helpers";
import { DeletedLoginError, refuseDeletedLogin } from "../deleted-logins";
import { bearerToken } from "../who-is";

export const appSessionRoute = new Hono()
  .get("/login", startAppLogin)
  // The end of a login: the one-time code becomes the app's session.
  .post("/session", zValidator("json", appSessionRequestSchema), async (c) => {
    c.header("Cache-Control", "no-store");
    const { code, verifier } = c.req.valid("json");
    const authUserId = takeCode(code, verifier);
    if (!authUserId) {
      return c.json<AppSessionRefusal>(
        { code: "bad-code", error: "Login did not finish. Please try again." },
        400,
      );
    }
    try {
      const userId = await ensureUserExists({ id: authUserId });
      // An account that is being deleted is still there for a moment.
      refuseDeletedLogin(authUserId);
      const token = await createAppSession(userId);
      return c.json<AppSessionResponse>({ token });
    } catch (error) {
      if (!(error instanceof DeletedLoginError)) throw error;
      return c.json<AppSessionRefusal>(
        { code: "account-deleted", error: error.message },
        403,
      );
    }
  })
  // No check of the origin: a browser never adds a Bearer header by itself.
  // Also 204 when there is no such session, so that the app can always finish.
  .post("/logout", async (c) => {
    await endAppSession(bearerToken(c));
    return c.body(null, 204);
  })
  .post("/ticket", async (c) => {
    const ticket = await createTicket(bearerToken(c));
    if (!ticket) return c.json({ error: "Unauthorized" }, 401);
    return c.json<TicketResponse>({ ticket });
  });
