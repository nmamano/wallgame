/**
 * The links that start a log-in or a sign-up. Each one carries the page to
 * come back to, so the server's callback returns the player there and not to
 * the home page (task B; the server's rule is in server/routes/auth-return.ts).
 *
 * Build the link when it is followed or rendered, from the page the player is
 * on at that moment.
 */

import { siteOrigin } from "./site-origin";

export type AuthAction = "login" | "register";

/** The page the player is on, as a site path with its query. */
export const currentSitePath = (): string =>
  typeof window === "undefined"
    ? "/"
    : `${window.location.pathname}${window.location.search}`;

export const authHref = (
  action: AuthAction,
  returnPath: string = currentSitePath(),
): string =>
  `${siteOrigin()}/api/${action}?return=${encodeURIComponent(returnPath)}`;

/**
 * Longer than the way to the sign-up form takes on a slow phone network, where
 * our page stood for about 3 seconds (2026-12-28).
 */
const STILL_HERE_MS = 10_000;

/**
 * Calls `onStillHere` once if the player is on this page after they set off to
 * the sign-up form: they came back to it with the back button, or they never
 * left because there is no network.
 *
 * A browser can keep the page as it was and show it again, and then only
 * `pageshow` tells it. The page's own first `pageshow` comes at its load, so
 * before any tap.
 */
export const whenStillHere = (
  onStillHere: () => void,
  page: EventTarget = window,
  limitMs: number = STILL_HERE_MS,
): void => {
  const done = () => {
    clearTimeout(timer);
    page.removeEventListener("pageshow", done);
    onStillHere();
  };
  const timer = setTimeout(done, limitMs);
  page.addEventListener("pageshow", done);
};
