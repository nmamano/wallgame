import { KindeSDKError } from "@kinde-oss/kinde-typescript-sdk";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  LINK_GUEST_GAMES_COOKIE,
  NEW_ACCOUNT_LINK_WINDOW_MS,
} from "../../shared/contracts/user";

/**
 * Where a player goes after they log in or sign up: back to the page they
 * left (task B), not to the home page. A guest who signs up right after a win
 * must land on that game again.
 *
 * /api/login and /api/register take `?return=<site path>` and keep it in a
 * short-lived cookie for the round trip through Kinde; /api/callback reads it
 * once and sends the player there. The cookie, not Kinde's state, carries it:
 * the callback is a top-level GET back to this site, so a SameSite=Lax cookie
 * comes with it.
 */
export const RETURN_COOKIE = "post_auth_path";

/** Long enough to sign up (Kinde form, email code), short enough to go stale. */
const RETURN_COOKIE_MAX_AGE_S = 30 * 60;
const MAX_RETURN_PATH_LENGTH = 512;
/** Any origin works: only "did it stay on this origin" is asked of it. */
const PROBE_ORIGIN = "https://return.invalid";

/**
 * The path itself when it is a page of this site, else null.
 *
 * Anything that could leave the site is refused, so the callback cannot be
 * turned into an open redirect: a protocol-relative "//evil.example", a
 * backslash (browsers read "/\evil.example" as "//evil.example"), control
 * characters, and an absolute URL. /api/ paths are refused too: returning to
 * /api/login would start the round trip again.
 */
export const safeReturnPath = (
  raw: string | null | undefined,
): string | null => {
  if (!raw || raw.length > MAX_RETURN_PATH_LENGTH) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  // eslint-disable-next-line no-control-regex
  if (raw.includes("\\") || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN) return null;
  // Not the raw text: "/.//evil.example" becomes "//evil.example" only here.
  if (url.pathname.startsWith("//")) return null;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return null;
  return `${url.pathname}${url.search}`;
};

/**
 * Keeps the request's `?return=` for the callback, or clears an old one: a
 * login started without a return path must not inherit the last one.
 */
export const rememberReturnPath = (c: Context): void => {
  const path = safeReturnPath(c.req.query("return"));
  if (path === null) {
    deleteCookie(c, RETURN_COOKIE, { path: "/" });
    return;
  }
  setCookie(c, RETURN_COOKIE, path, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Lax",
    maxAge: RETURN_COOKIE_MAX_AGE_S,
  });
};

/**
 * Where the callback sends the player: the kept path, read once, or home.
 * The cookie is checked again here, because a cookie is client input.
 */
export const takeReturnPath = (c: Context, otherwise = "/"): string => {
  const path = safeReturnPath(getCookie(c, RETURN_COOKIE));
  deleteCookie(c, RETURN_COOKIE, { path: "/" });
  return path ?? otherwise;
};

/**
 * Where the callback sends a person whose sign-in did not finish: the page
 * with "Log in" and "Sign up", or their profile if they are signed in after
 * all. Never /api/login itself: a sign-in that always fails would go round in
 * a circle.
 */
const SIGN_IN_PAGE = "/profile";

/**
 * A person who cancelled, at Google for example, goes back to the page they
 * left, such as the game they won. After any other fault they still want to
 * sign in, so they get the page for it.
 */
export const pageAfterFailedSignIn = (c: Context): string =>
  c.req.query("error") === "access_denied"
    ? takeReturnPath(c, SIGN_IN_PAGE)
    : SIGN_IN_PAGE;

/**
 * Why a sign-in did not finish, for the log. The Kinde library writes a value
 * into three kinds of message, and those messages never go to the log: the
 * state, the client secret, and a whole token when it cannot check the token
 * (also when Kinde's public keys do not load). The last kind is its own error
 * class, which carries a code.
 */
export const signInFailureReason = (error: unknown): string => {
  if (error instanceof KindeSDKError) return error.errorCode;
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith("Authentication flow:")) {
    return message.endsWith("Expected: State not found")
      ? "no state cookie"
      : "wrong state";
  }
  if (message.startsWith("Invalid client secret")) {
    return "invalid client secret";
  }
  // Some of these hold text from the address (?error=...).
  return message.slice(0, 200);
};

/**
 * Asks the page to send this browser's anonymous id once (task B). Set by
 * the callback after every sign-in, so a sign-up that starts on Kinde's own
 * "create account" link, or that a stray /api/login request follows, still
 * gets it. Readable by the page on purpose: the page must see it to send the
 * id. It grants nothing: the server links only to a new account.
 */
export const markSignedIn = (c: Context): void => {
  setCookie(c, LINK_GUEST_GAMES_COOKIE, "1", {
    path: "/",
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Lax",
    maxAge: NEW_ACCOUNT_LINK_WINDOW_MS / 1000,
  });
};

/** The page has sent its id: it does not send it again. */
export const clearSignedIn = (c: Context): void => {
  deleteCookie(c, LINK_GUEST_GAMES_COOKIE, { path: "/" });
};
