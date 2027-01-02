/**
 * The sign-in of a server with one player, for the tests: the same addresses,
 * answers and checks as server/app-login.ts and server/app-sessions.ts, without
 * Kinde and a database.
 */
import { createHash, randomBytes } from "node:crypto";
import type {
  AppSessionRefusal,
  AppSessionRequest,
  AppSessionResponse,
  TicketResponse,
} from "../../shared/contracts/app-session.ts";
import type { DeleteAccountResponse } from "../../shared/contracts/account.ts";
import type { SettingsResponse } from "../../shared/contracts/settings.ts";
import type {
  LinkGuestGamesResponse,
  MeResponse,
} from "../../shared/contracts/user.ts";

const PLAYER = "Emmy";
const SETTINGS: SettingsResponse = {
  displayName: PLAYER.toLowerCase(),
  capitalizedDisplayName: PLAYER,
  hasChosenDisplayName: true,
  nameLocked: false,
  boardTheme: "default",
  pawnColor: "default",
  defaultVariant: "standard",
  defaultTimeControl: "rapid",
  defaultRatedStatus: false,
  variantSettings: [],
};
const LINKED: LinkGuestGamesResponse = { linked: 1, newAccount: true };

const newSecret = () => randomBytes(32).toString("base64url");

export const makeLoginServer = () => {
  const challenges = new Map<string, string>();
  const tokens = new Set<string>();
  const tickets = new Set<string>();
  /** Undefined: this server has no such address, and other code answers. */
  const answer = (
    path: string,
    authorization: string | null | undefined,
    body: string | null,
  ): { status: number; body?: unknown } | undefined => {
    const token = authorization?.replace("Bearer ", "");
    const isPlayer = token !== undefined && tokens.has(token);
    const ifPlayer = (good: unknown) =>
      isPlayer
        ? { status: 200, body: good }
        : { status: 401, body: { error: "Unauthorized" } };
    switch (path) {
      case "/api/me":
        return token === undefined
          ? { status: 200, body: { user: null } satisfies MeResponse }
          : ifPlayer({ user: { id: "emmy" } } satisfies MeResponse);
      case "/api/settings":
        return ifPlayer(SETTINGS);
      case "/api/me/guest-games":
        return ifPlayer(LINKED);
      case "/api/app/session": {
        const { code, verifier } = JSON.parse(body ?? "") as AppSessionRequest;
        const challenge = challenges.get(code);
        challenges.delete(code);
        const hash = createHash("sha256").update(verifier).digest("base64url");
        if (hash !== challenge)
          return {
            status: 400,
            body: { code: "bad-code", error: "no" } satisfies AppSessionRefusal,
          };
        const session: AppSessionResponse = { token: newSecret() };
        tokens.add(session.token);
        return { status: 200, body: session };
      }
      case "/api/app/ticket": {
        const ticket = newSecret();
        if (isPlayer) tickets.add(ticket);
        return ifPlayer({ ticket } satisfies TicketResponse);
      }
      case "/api/account/delete":
        if (!isPlayer) return ifPlayer(undefined);
        tokens.clear();
        return {
          status: 200,
          body: { status: "deleted" } satisfies DeleteAccountResponse,
        };
      case "/api/app/logout":
        tokens.delete(token ?? "");
        return { status: 204 };
    }
  };
  return {
    answer,
    /** The person has signed in at Kinde: the code for the app. */
    codeFor: (challenge: string) => {
      const code = newSecret();
      challenges.set(code, challenge);
      return code;
    },
    /** One socket uses a ticket up. */
    takeTicket: (ticket: string | null) =>
      ticket !== null && tickets.delete(ticket),
    /** As after 90 days, or on another device. */
    endEachLogin: () => tokens.clear(),
    openLogins: () => tokens.size,
  };
};
