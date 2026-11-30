import { z } from "zod";
import { ANONYMOUS_ID_PATTERN } from "../domain/anonymous-id";

export interface User {
  id: string;
  email?: string | null;
  given_name?: string | null;
  family_name?: string | null;
  picture?: string | null;
}

export interface MeResponse {
  user: User | null;
}

/**
 * A sign-up links this browser's earlier guest games to the new account
 * (task B; Nil, 2026-11-22: all of this browser's guest games; on a shared
 * browser they go to whoever signs up there first).
 *
 * /api/callback sets this cookie after EVERY sign-in, so the page sends the
 * browser's anonymous id once. Only the page knows that id (it lives in
 * localStorage), so the link cannot happen in the callback. The cookie only
 * asks the page to send it; whether anything links is the server's call, on
 * the account's age (NEW_ACCOUNT_LINK_WINDOW_MS below).
 * It used to be set by /api/register and cleared by /api/login, and a stray
 * /api/login after a sign-up wiped it (2026-11-30).
 */
export const LINK_GUEST_GAMES_COOKIE = "wg_link_guest_games";

/**
 * How long after its account row is made an account can still take this
 * browser's guest games (task B).
 *
 * The row is made in /api/callback (or on the first signed-in request), and
 * the page sends its anonymous id right after it loads. Measured in the
 * production log 2026-11-27..30, the 2 sign-ups there: register to callback
 * 15.1 s and 13.9 s (the whole Kinde form, before the row exists), callback
 * to the page's next request 0.63 s and 0.65 s, callback to the link request
 * 1.16 s. 10 minutes is about 500 times the measured gap and 40 times the
 * whole sign-up, for a slow phone or a page left in the background.
 *
 * Outside it, an account is an existing one: it never takes guest games.
 * Also the cookie's lifetime: after it, the page has nothing left to ask.
 */
export const NEW_ACCOUNT_LINK_WINDOW_MS = 10 * 60 * 1000;

export const linkGuestGamesSchema = z.object({
  anonymousId: z.string().regex(ANONYMOUS_ID_PATTERN),
});

export interface LinkGuestGamesResponse {
  /** Seats newly linked to the account. */
  linked: number;
}
