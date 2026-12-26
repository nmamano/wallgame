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
export const kindeClient = createKindeServerClient(
  GrantType.AUTHORIZATION_CODE,
  {
    authDomain: process.env.KINDE_DOMAIN!,
    clientId: process.env.KINDE_CLIENT_ID!,
    clientSecret: process.env.KINDE_CLIENT_SECRET,
    redirectURL: process.env.KINDE_REDIRECT_URI!,
    logoutRedirectURL: process.env.KINDE_LOGOUT_REDIRECT_URI,
  },
);

export const sessionManager = (c: Context): SessionManager => ({
  getSessionItem(key: string) {
    return Promise.resolve(getCookie(c, key));
  },
  setSessionItem(key: string, value: unknown) {
    const isProduction = process.env.NODE_ENV === "production";
    const cookieOptions = {
      httpOnly: true,
      secure: isProduction, // Only require HTTPS in production (localhost doesn't have HTTPS)
      sameSite: "Lax",
    } as const;
    if (typeof value === "string") {
      setCookie(c, key, value, cookieOptions);
    } else {
      setCookie(c, key, JSON.stringify(value), cookieOptions);
    }
    return Promise.resolve();
  },
  removeSessionItem(key: string) {
    deleteCookie(c, key);
    return Promise.resolve();
  },
  destroySession() {
    ["id_token", "access_token", "user", "refresh_token"].forEach((key) => {
      deleteCookie(c, key);
    });
    return Promise.resolve();
  },
});
