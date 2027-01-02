/**
 * The phone app's sign-in.
 *
 * THESE NAMES ARE FOR EVER. An app from the store speaks them also with a much newer
 * server, and no check of its build stops it here (server/app-build.ts):
 *
 * - GET /api/app/login?action=&challenge=, in the phone's browser window. "register"
 *   opens the sign-up form, anything else the log-in. The challenge is the SHA-256 of
 *   the app's verifier, in base64url. 302 to Kinde, or 400.
 * - https://wallgame.io/app/auth?code= or ?error=, which opens the app again.
 * - POST /api/app/session with AppSessionRequest. 200 AppSessionResponse, 400 and 403
 *   AppSessionRefusal, 5xx for a fault.
 * - POST /api/app/ticket and POST /api/app/logout.
 *
 * The app reads each answer and each error that it does not know as "failed".
 */
import { z } from "zod";

/** In the address that opens the app. "deleted": the account was deleted. */
export type AppLoginError = "failed" | "deleted";

export const appSessionRequestSchema = z.object({
  /** For one try, within a minute. */
  code: z.string(),
  /** Stays in the app until now: it proves that the app began this login. */
  verifier: z.string(),
});
export type AppSessionRequest = z.infer<typeof appSessionRequestSchema>;

/** The app's login from now on, as "Authorization: Bearer". */
export interface AppSessionResponse {
  token: string;
}

export interface AppSessionRefusal {
  /** "bad-code" with a 400, "account-deleted" with a 403. */
  code: "bad-code" | "account-deleted";
  error: string;
}

/** POST /api/app/ticket: goes into a game socket's address as `ticket`. */
export interface TicketResponse {
  ticket: string;
}
