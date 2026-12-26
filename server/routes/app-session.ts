/** /api/app: the phone app's own sign-in (server/app-sessions.ts). */
import { Hono } from "hono";
import type { TicketResponse } from "../../shared/contracts/app-session";
import { createTicket, endAppSession } from "../app-sessions";
import { bearerToken } from "../who-is";

export const appSessionRoute = new Hono()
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
