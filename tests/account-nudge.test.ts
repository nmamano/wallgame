/**
 * The account offer after a guest's win or solved video puzzle: who gets
 * offered an account, and who does not.
 *
 * No browser needed: the session storage is injected, which is also the only
 * way to reach the interesting failures. A real `sessionStorage` cannot be
 * asked to accept a write and silently drop it, and that case is precisely the
 * one that would turn an offer shown once into one shown after every win.
 *
 * The suppression reasons are asserted rather than just "nothing was shown".
 * Two rules that both suppress are indistinguishable from a boolean, so a
 * boolean assertion would keep passing with one of them broken.
 */

import { describe, it, expect } from "bun:test";
import {
  decideWinOffer,
  rememberWinOfferTap,
  winOfferTrigger,
  type GameFinish,
} from "../frontend/src/lib/account-nudge";
import type { IdStorage } from "../frontend/src/lib/anonymous-id";
import type { PlayerId } from "../shared/domain/game-types";

/** An ordinary storage that remembers what it is told. */
function workingStorage(): IdStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

/** Storage that throws on contact, as some privacy modes do. */
function throwingStorage(): IdStorage {
  return {
    getItem: () => {
      throw new Error("access denied");
    },
    setItem: () => {
      throw new Error("access denied");
    },
  };
}

/**
 * Storage that accepts every write and keeps none of them - the failure a real
 * `sessionStorage` cannot be asked to perform, and the one that would quietly
 * show the offer after every win.
 */
function lyingStorage(): IdStorage {
  const dropped = new Map<string, string>();
  return {
    getItem: () => null,
    setItem: (key, value) => {
      dropped.set(key, value);
    },
  };
}

/** A finished game this viewer played and won. */
function playedFinish(overrides: Partial<GameFinish> = {}): GameFinish {
  return {
    gameStatus: "finished",
    result: { reason: "capture", winner: 1 as PlayerId },
    hasSeat: true,
    isReadOnly: false,
    isPuzzle: false,
    ...overrides,
  };
}

describe("the offer after a win (task B)", () => {
  const won = (overrides: Partial<GameFinish> = {}) => ({
    ...playedFinish(overrides),
    viewerWon: true,
    isVideoPuzzle: false,
    isOnline: true,
    moveCount: 20,
  });

  it("offers after a counted game this viewer won", () => {
    expect(winOfferTrigger(won())).toBe("win");
  });

  it("offers nothing after a loss, an abort, a replay or with no seat", () => {
    expect(winOfferTrigger({ ...won(), viewerWon: false })).toBeNull();
    expect(
      winOfferTrigger(
        won({ result: { reason: "aborted" } as GameFinish["result"] }),
      ),
    ).toBeNull();
    expect(winOfferTrigger(won({ isReadOnly: true }))).toBeNull();
    expect(winOfferTrigger(won({ hasSeat: false }))).toBeNull();
    expect(winOfferTrigger(won({ gameStatus: "playing" }))).toBeNull();
    // A local game is never stored: "save this game" would be false.
    expect(winOfferTrigger({ ...won(), isOnline: false })).toBeNull();
    // A win before both sides moved is never stored (persistence.ts).
    expect(winOfferTrigger({ ...won(), moveCount: 1 })).toBeNull();
    expect(winOfferTrigger({ ...won(), moveCount: 2 })).toBe("win");
  });

  it("offers after a solved video puzzle, not after a saved puzzle", () => {
    expect(
      winOfferTrigger({ ...won({ isPuzzle: true }), isVideoPuzzle: true }),
    ).toBe("puzzle");
    expect(winOfferTrigger(won({ isPuzzle: true }))).toBeNull();
  });

  const guest = (
    overrides: Partial<Parameters<typeof decideWinOffer>[0]> = {},
  ) =>
    decideWinOffer({
      gameId: "won",
      trigger: "win",
      embedded: false,
      authSettled: true,
      isLoggedIn: false,
      session: workingStorage(),
      ...overrides,
    });

  it("shows once per session", () => {
    const session = workingStorage();
    expect(guest({ session })).toEqual({ show: true, trigger: "win" });
    expect(guest({ session, trigger: "puzzle" })).toEqual({
      show: false,
      because: "already-shown-this-session",
    });
  });

  it("shows again on the game whose offer was tapped, and on no other", () => {
    const session = workingStorage();
    const again = { show: true, trigger: "win" } as const;
    expect(guest({ session })).toEqual(again);
    // Seen but not tapped: a reload of the same game offers nothing.
    expect(guest({ session }).show).toBe(false);

    rememberWinOfferTap("won", session);
    expect(guest({ session })).toEqual(again);
    expect(guest({ session })).toEqual(again);
    expect(guest({ session, gameId: "the next win" }).show).toBe(false);
    expect(guest({ session, isLoggedIn: true })).toEqual({
      show: false,
      because: "signed-in",
    });
  });

  it("a tap is no error when the session cannot keep it", () => {
    for (const session of [undefined, throwingStorage(), lyingStorage()])
      expect(() => rememberWinOfferTap("won", session)).not.toThrow();
  });

  it("names the rule that stopped it", () => {
    expect(guest({ trigger: null })).toEqual({
      show: false,
      because: "no-win",
    });
    expect(guest({ embedded: true })).toEqual({
      show: false,
      because: "portal-frame",
    });
    expect(guest({ authSettled: false })).toEqual({
      show: false,
      because: "auth-unsettled",
    });
    expect(guest({ isLoggedIn: true })).toEqual({
      show: false,
      because: "signed-in",
    });
    for (const session of [undefined, throwingStorage(), lyingStorage()]) {
      expect(guest({ session })).toEqual({
        show: false,
        because: "storage-unavailable",
      });
    }
  });
});
