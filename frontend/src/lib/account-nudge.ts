/**
 * The account offer after a guest's win or solved video puzzle: whether to
 * show it, and the once-per-session bookkeeping.
 *
 * All of it lives here as pure functions over injected storage, for the same
 * reason `anonymous-id.ts` does: this project has no React test harness, so a
 * rule that decided this from inside an effect could only ever be checked by
 * reading it. Everything here is checked by running it.
 *
 * The first-game toast that also lived here was removed on 2026-12-14 (Nil,
 * ask cd86682a: 0 sign-up clicks in about 200 shows, while this offer got
 * all 12; board task d666eb16).
 */

import type { GameResult, GameStatus } from "../../../shared/domain/game-types";
import {
  endedBeforeBothPlayersMoved,
  isCountedResult,
} from "../../../shared/domain/game-utils";
import type { IdStorage } from "./anonymous-id";

const SHOWN_VALUE = "1";

/**
 * What we ask analytics to count, named here rather than at the call site so a
 * test can pin the strings without rendering anything.
 *
 * These two are the whole instrumentation, and the pair is the point: on its
 * own "no signups" cannot distinguish an offer nobody saw from one everybody
 * declined. Shown-minus-clicked is the wording's problem; clicked-minus-signups
 * is the identity provider's.
 *
 * Their `trigger` parameter is the WinOfferTrigger ("win" or "puzzle"). GA
 * rows up to 2026-12-14 also hold "first-game", the removed toast's.
 *
 * GA4 event names are snake_case and capped at 40 characters.
 */
export const NUDGE_SHOWN_EVENT = "account_nudge_shown";
export const NUDGE_SIGNUP_CLICK_EVENT = "account_nudge_signup_click";

/**
 * A finish, described by everything that decides whether this viewer actually
 * played a real game - the question that comes before any offer.
 */
export interface GameFinish {
  gameStatus: GameStatus | null;
  /** The finished game's result. Null until there is one. */
  result: GameResult | null;
  /** This viewer holds a seat, i.e. `primaryLocalPlayerId !== null`. */
  hasSeat: boolean;
  /** Spectating or watching a replay. */
  isReadOnly: boolean;
  isPuzzle: boolean;
}

// ---------------------------------------------------------------------------
// The offer after a win (task B; Nil, 2026-11-22). Inline in the end panel,
// not a toast: a toast closes on the same tap that starts the next game.
// ---------------------------------------------------------------------------

/** A won game, or a solved video puzzle. */
export type WinOfferTrigger = "win" | "puzzle";

/** The session mark of the one offer a session may show. */
const WIN_OFFER_SHOWN_KEY = "wall-game-win-offer-shown";
/** The game whose offer this session's player tapped. */
const WIN_OFFER_TAPPED_KEY = "wall-game-win-offer-tapped";

/**
 * Notes the tap, before the player leaves for the sign-up form. If they come
 * back without an account, that game shows its offer again (Nil, 2026-12-28).
 */
export function rememberWinOfferTap(
  gameId: string,
  session: IdStorage | undefined,
): void {
  try {
    session?.setItem(WIN_OFFER_TAPPED_KEY, gameId);
  } catch {
    // Then the offer stays "once per session" for this player too.
  }
}

/**
 * What this finish offers, if anything: a won game that the server stores
 * ("win"), or a solved video puzzle ("puzzle"). The text says "save this
 * game", so only a game that is stored gets it. A saved puzzle offers
 * nothing: /puzzles already asks its solvers to log in.
 */
export function winOfferTrigger(
  finish: GameFinish & {
    viewerWon: boolean;
    isVideoPuzzle: boolean;
    /**
     * The game runs on the server, which stores it. A local game (hot-seat,
     * the in-browser bot) is never stored, so "save this game" would be false.
     */
    isOnline: boolean;
    /**
     * Plies played. The server stores no game that ended before both sides
     * moved (persistence.ts), so a win on the first ply is not offered.
     */
    moveCount: number;
  },
): WinOfferTrigger | null {
  if (
    finish.gameStatus !== "finished" ||
    !isCountedResult(finish.result) ||
    !finish.hasSeat ||
    finish.isReadOnly ||
    !finish.viewerWon ||
    !finish.isOnline ||
    endedBeforeBothPlayersMoved(finish.moveCount)
  ) {
    return null;
  }
  if (finish.isPuzzle) return finish.isVideoPuzzle ? "puzzle" : null;
  return "win";
}

export type WinOfferSuppression =
  | "no-win"
  | "portal-frame"
  | "auth-unsettled"
  | "signed-in"
  | "already-shown-this-session"
  | "storage-unavailable";

export type WinOfferDecision =
  | { show: true; trigger: WinOfferTrigger }
  | { show: false; because: WinOfferSuppression };

/**
 * Whether to show the offer now, claiming the session's one offer when it
 * does. The one exception is the game whose offer the player tapped: see
 * rememberWinOfferTap. No session storage means no offer: without the mark, "once per
 * session" would become "after every win".
 */
export function decideWinOffer(input: {
  gameId: string;
  trigger: WinOfferTrigger | null;
  embedded: boolean;
  authSettled: boolean;
  isLoggedIn: boolean;
  session: IdStorage | undefined;
}): WinOfferDecision {
  if (input.trigger === null) return { show: false, because: "no-win" };
  if (input.embedded) return { show: false, because: "portal-frame" };
  if (!input.authSettled) return { show: false, because: "auth-unsettled" };
  if (input.isLoggedIn) return { show: false, because: "signed-in" };
  if (!input.session) return { show: false, because: "storage-unavailable" };
  try {
    if (input.session.getItem(WIN_OFFER_SHOWN_KEY) === SHOWN_VALUE) {
      if (input.session.getItem(WIN_OFFER_TAPPED_KEY) === input.gameId) {
        return { show: true, trigger: input.trigger };
      }
      return { show: false, because: "already-shown-this-session" };
    }
    input.session.setItem(WIN_OFFER_SHOWN_KEY, SHOWN_VALUE);
    if (input.session.getItem(WIN_OFFER_SHOWN_KEY) !== SHOWN_VALUE) {
      return { show: false, because: "storage-unavailable" };
    }
  } catch {
    return { show: false, because: "storage-unavailable" };
  }
  return { show: true, trigger: input.trigger };
}
