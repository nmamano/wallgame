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

/** For the API client: throws UpdateNeededError with the server's words. */
export const fetchWithBuildCheck = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => {
  const response = await fetch(input, init);
  if (response.status !== 409) return response;
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown; error?: string } | null;
  if (body?.code !== UPDATE_NEEDED) return response;
  reportRefusal((init?.method ?? "GET") !== "GET");
  throw new UpdateNeededError(body.error);
};

/** Each owner of the mark, as two can hold it at once. */
const holders = new Set<symbol>();
const showMark = () => {
  if (holders.size > 0) document.documentElement.dataset.appHold = "";
  else delete document.documentElement.dataset.appHold;
};

/**
 * The app must not restart now: a game or a piece of work would be lost. Call
 * the answer when that is over, also after a fault, or the app never updates.
 */
export const holdAppRestart = (): (() => void) => {
  const holder = Symbol();
  holders.add(holder);
  showMark();
  return () => {
    holders.delete(holder);
    showMark();
  };
};

/**
 * holdAppRestart for a page, while `hasGame`. Each page with a board needs it
 * (tests/mobile-game-page.test.ts). It must not be true for a page that the
 * server refused: that page would wait for its update for ever.
 */
export const useAppHold = (hasGame: boolean) => {
  // A layout effect: the mark is there with the first picture of the board.
  useLayoutEffect(() => {
    if (hasGame) return holdAppRestart();
  }, [hasGame]);
};
