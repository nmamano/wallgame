/**
 * What the site's code says to the phone app's start script
 * (mobile/web/app-start.ts), which loads a new build and then restarts the page.
 * On the site itself nobody listens.
 */
import { useLayoutEffect } from "react";
import {
  UPDATE_NEEDED,
  UPDATE_NEEDED_EVENT,
  type UpdateNeededDetail,
} from "../../../shared/contracts/app-build";

/** The server runs another build and refused a request of this one. */
export class UpdateNeededError extends Error {}

/** `wanted`: the person asked for it, and must see why nothing comes. */
const reportUpdateNeeded = (wanted: boolean) =>
  window.dispatchEvent(
    new CustomEvent<UpdateNeededDetail>(UPDATE_NEEDED_EVENT, {
      detail: { wanted },
    }),
  );

/**
 * The home page asks for bots and games by itself, and works without them. On
 * any other page, the refused thing is what the person came for.
 */
export const reportRefusal = (startsSomething: boolean) =>
  reportUpdateNeeded(startsSomething || window.location.pathname !== "/");

/**
 * For the app's API client: with the player's login, and it throws
 * UpdateNeededError with the server's words.
 */
export const fetchWithBuildCheck = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => {
  const { fetchWithLogin } = await import("./phone-login");
  const response = await fetchWithLogin(
    input instanceof Request ? input.url : String(input),
    init,
  );
  if (response.status !== 409) return response;
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown; error?: string } | null;
  if (body?.code !== UPDATE_NEEDED) return response;
  reportRefusal((init?.method ?? "GET") !== "GET");
  throw new UpdateNeededError(body.error);
};

/**
 * What the player does on a page that must not restart. It tells the phone's back
 * button what a press would lose, and keeps the screen on (phone.ts):
 * "board": a game or a line still runs. Not a finished one, which the app must
 * not restart either.
 * "work": a piece of work that must not be cut, and that ends by itself.
 */
export type AppUse = "board" | "work";

/** Each owner of the mark, as two can hold it at once. */
const holders = new Map<symbol, AppUse | undefined>();
const showMark = () => {
  const { dataset } = document.documentElement;
  if (holders.size > 0) dataset.appHold = "";
  else delete dataset.appHold;
  const uses = [...holders.values()];
  const use = (["work", "board"] as const).find((one) => uses.includes(one));
  if (use) dataset.appUse = use;
  else delete dataset.appUse;
};

/**
 * The app must not restart now: a game or a piece of work would be lost. Call
 * the answer when that is over, also after a fault, or the app never updates.
 */
export const holdAppRestart = (use?: AppUse): (() => void) => {
  const holder = Symbol();
  holders.set(holder, use);
  showMark();
  return () => {
    holders.delete(holder);
    showMark();
  };
};

/** When nothing holds the page any more: at once, or after the game. */
export const whenRestartIsFree = async (): Promise<void> => {
  while (holders.size > 0) await new Promise((done) => setTimeout(done, 500));
};

/**
 * holdAppRestart for a page, while `hasGame`. Each page with a board needs it
 * (tests/mobile-game-page.test.ts). It must not be true for a page that the
 * server refused: that page would wait for its update for ever.
 */
export const useAppHold = (hasGame: boolean, use: AppUse | undefined) => {
  // A layout effect: the mark is there with the first picture of the board.
  useLayoutEffect(() => {
    if (hasGame) return holdAppRestart(use);
  }, [hasGame, use]);
};
