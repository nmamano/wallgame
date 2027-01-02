/**
 * The mark "a sign-in has just finished: send this browser's guest id once"
 * (LINK_GUEST_GAMES_COOKIE in shared/contracts/user.ts). On the site the server
 * sets and ends it, with a cookie. The phone app gets no cookies, so there the
 * page does both.
 */
import { isPhoneApp } from "./on-phone";
import { LINK_GUEST_GAMES_COOKIE } from "../../../shared/contracts/user";

const APP_MARK = "wall-game-app-link-guest-games";

/** In the app, at the end of a sign-in. */
export const markForGuestGames = (): void =>
  localStorage.setItem(APP_MARK, "1");

export const hasGuestGamesMark = (): boolean =>
  isPhoneApp()
    ? localStorage.getItem(APP_MARK) !== null
    : typeof document !== "undefined" &&
      document.cookie
        .split(";")
        .some((part) => part.trim() === `${LINK_GUEST_GAMES_COOKIE}=1`);

/**
 * The server has answered, and not with a fault of its own. Without this the app
 * asks again with its next page.
 */
export const endGuestGamesMark = (): void => {
  if (isPhoneApp()) localStorage.removeItem(APP_MARK);
};
