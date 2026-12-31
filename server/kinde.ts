// Largely based on:
// https://github.com/meech-ward/Bun-Hono-React-Expense-Tracker/blob/main/server/routes/auth.ts
/* Settings on the Kinde dashboard:

Allowed callback URLs:
http://localhost:5173/api/callback (the vite proxy)
https://wallgame.io/api/callback

Allowed logout redirect URLs:
http://localhost:5173 (the vite proxy)
https://wallgame.io

Setting on .env:

KINDE_SITE_URL=http://localhost:5173
KINDE_LOGOUT_REDIRECT_URI=http://localhost:5173
KINDE_REDIRECT_URI=http://localhost:5173/api/callback
*/

import {
  createKindeServerClient,
  GrantType,
  type SessionManager,
} from "@kinde-oss/kinde-typescript-sdk";
import { type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

// Client for authorization code flow
const sdk = createKindeServerClient(GrantType.AUTHORIZATION_CODE, {
  authDomain: process.env.KINDE_DOMAIN!,
  clientId: process.env.KINDE_CLIENT_ID!,
  clientSecret: process.env.KINDE_CLIENT_SECRET,
  redirectURL: process.env.KINDE_REDIRECT_URI!,
  logoutRedirectURL: process.env.KINDE_LOGOUT_REDIRECT_URI,
});

/** As for a deletion (kinde-deletion.ts). */
const TIME_LIMIT_MS = 10_000;

/**
 * The SDK's calls to Kinde have no time limit. A player would wait until our
 * own server drops the request (index.ts), and the proxy would then send it
 * again, with a sign-in code that is good for one use.
 *
 * The call itself goes on, and its late answer counts for nothing.
 */
const inTime =
  <Args extends unknown[], Answer>(ask: (...args: Args) => Promise<Answer>) =>
  async (...args: Args): Promise<Answer> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("no answer from Kinde in time")),
        TIME_LIMIT_MS,
      );
    });
    try {
      return await Promise.race([ask(...args), limit]);
    } finally {
      clearTimeout(timer);
    }
  };

/** What we use of the SDK. The first three only build an address. */
export const kindeClient = {
  login: sdk.login,
  register: sdk.register,
  logout: sdk.logout,
  handleRedirectToApp: inTime(sdk.handleRedirectToApp),
  isAuthenticated: inTime(sdk.isAuthenticated),
  getUserProfile: inTime(sdk.getUserProfile),
  getClaimValue: inTime(sdk.getClaimValue),
};

const DAY_S = 24 * 60 * 60;
/**
 * How long the browser keeps each cookie, by the Kinde library's names. Without
 * a lifetime, a cookie is gone when the browser ends, and a phone ends it by
 * itself.
 */
const MAX_AGE_S: Record<string, number> = {
  // What ties the callback to this browser. The player leaves the browser to
  // read the code in their email. A day, because Kinde's page can stay open for
  // hours and then send a new code.
  "ac-state-key": DAY_S,
  // The login. Each renewal sets all three again. Kinde renews a login for 15
  // days (its setting for our application), so a longer life has no use.
  access_token: 15 * DAY_S,
  id_token: 15 * DAY_S,
  refresh_token: 15 * DAY_S,
};

/**
 * Kinde's tokens in the browser's cookies.
 *
 * A cookie that a request sets cannot be read before the next request, so this
 * also remembers what it has set. Without that, the callback does not know who
 * has signed in, and each question about an expired token would renew it again.
 */
export const sessionManager = (c: Context): SessionManager => {
  const set = new Map<string, unknown>();
  const remove = (key: string) => {
    set.set(key, undefined);
    deleteCookie(c, key);
  };
  return {
    getSessionItem(key: string) {
      return Promise.resolve(set.has(key) ? set.get(key) : getCookie(c, key));
    },
    setSessionItem(key: string, value: unknown) {
      const isProduction = process.env.NODE_ENV === "production";
      const cookieOptions = {
        httpOnly: true,
        secure: isProduction, // Only require HTTPS in production (localhost doesn't have HTTPS)
        sameSite: "Lax",
        maxAge: MAX_AGE_S[key],
      } as const;
      set.set(key, value);
      if (typeof value === "string") {
        setCookie(c, key, value, cookieOptions);
      } else {
        setCookie(c, key, JSON.stringify(value), cookieOptions);
      }
      return Promise.resolve();
    },
    removeSessionItem(key: string) {
      remove(key);
      return Promise.resolve();
    },
    destroySession() {
      ["id_token", "access_token", "user", "refresh_token"].forEach(remove);
      return Promise.resolve();
    },
  };
};
