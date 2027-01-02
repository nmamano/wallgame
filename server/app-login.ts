/**
 * The phone app's sign-in, from the phone's browser window to a one-time code
 * (info/mobile-apps.md, section 1). The app then swaps the code for its session
 * (routes/app-session.ts).
 *
 * Kinde sends the person back to the site's own callback. The cookie below says
 * which login is the app's. The app's way reads, sets and removes no other
 * cookie: the phone's browser may also be signed in on the site.
 */
import { createHash, randomBytes } from "node:crypto";
import type { SessionManager } from "@kinde-oss/kinde-typescript-sdk";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppLoginError } from "../shared/contracts/app-session";
import { kindeClient } from "./kinde";
import { formatFields } from "./log-line";
import { signInFailureReason } from "./routes/auth-return";
import { SITE_ORIGIN } from "./routes/seo";
import { deletedLoginOf } from "./who-is";

const newSecret = () => randomBytes(32).toString("base64url");
/** The form of our secrets, and of a SHA-256 in base64url. */
const SECRET = /^[\w-]{43}$/;

/** `<state>.<challenge>`. Only the callback gets it. */
const LOGIN_COOKIE = "app_login";
const CALLBACK_PATH = "/api/callback";
/** As the state of a login on the site (kinde.ts). */
const LOGIN_COOKIE_MAX_AGE_S = 24 * 60 * 60;

/**
 * Kinde's tokens for one request. A new one for each login, and never the
 * site's, where the library would take the state of an older login.
 *
 * It must never really wait: the library keeps the state on an object that
 * all logins share, from setSessionItem until it has built the address.
 */
const memoryStore = (items: Record<string, unknown> = {}): SessionManager => {
  const kept = new Map(Object.entries(items));
  const done = Promise.resolve();
  return {
    getSessionItem: (key) => Promise.resolve(kept.get(key)),
    setSessionItem(key, value) {
      kept.set(key, value);
      return done;
    },
    removeSessionItem(key) {
      kept.delete(key);
      return done;
    },
    destroySession() {
      kept.clear();
      return done;
    },
  };
};

/** GET /api/app/login, in the phone's browser window. */
export const startAppLogin = async (c: Context): Promise<Response> => {
  const challenge = c.req.query("challenge") ?? "";
  if (!SECRET.test(challenge)) return c.json({ error: "Bad challenge" }, 400);
  const state = newSecret();
  const open =
    c.req.query("action") === "register"
      ? kindeClient.register
      : kindeClient.login;
  // Without "login", Kinde signs in the last person of this browser and asks
  // nothing (measured 2027-01-01). A log-out in the app does not reach Kinde.
  const address = await open(memoryStore(), {
    state,
    authUrlParams: { prompt: "login" },
  });
  setCookie(c, LOGIN_COOKIE, `${state}.${challenge}`, {
    path: CALLBACK_PATH,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Lax",
    maxAge: LOGIN_COOKIE_MAX_AGE_S,
  });
  c.header("Cache-Control", "no-store");
  return c.redirect(address.toString());
};

interface AppLogin {
  state: string;
  challenge: string;
}

/** The app's login that this callback ends, or null: then it is the site's. */
export const appLoginOf = (c: Context): AppLogin | null => {
  const [state = "", challenge = ""] = (getCookie(c, LOGIN_COOKIE) ?? "").split(
    ".",
  );
  return SECRET.test(state) &&
    SECRET.test(challenge) &&
    c.req.query("state") === state
    ? { state, challenge }
    : null;
};

const CODE_MS = 60_000;
/** In memory, as one process serves all. A restart costs one more try. */
const openCodes = new Map<
  string,
  { authUserId: string; challenge: string; expiresAt: number }
>();

const createCode = (authUserId: string, challenge: string): string => {
  const now = Date.now();
  for (const [code, { expiresAt }] of openCodes)
    if (expiresAt <= now) openCodes.delete(code);
  const code = newSecret();
  openCodes.set(code, { authUserId, challenge, expiresAt: now + CODE_MS });
  return code;
};

/**
 * Who signed in, or null when the code is not good. Any try uses the code up. Only
 * the app that began the login has the verifier of its challenge.
 */
export const takeCode = (code: string, verifier: string): string | null => {
  const login = openCodes.get(code);
  openCodes.delete(code);
  if (!login || login.expiresAt <= Date.now()) return null;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return challenge === login.challenge ? login.authUserId : null;
};

const authUserIdAfterCallback = async (
  url: URL,
  state: string,
): Promise<{ authUserId: string } | { error: AppLoginError }> => {
  const store = memoryStore({ "ac-state-key": state });
  await kindeClient.handleRedirectToApp(store, url);
  // The sweep of server/account-deletion.ts goes on with the deletion itself.
  if (await deletedLoginOf(store)) return { error: "deleted" };
  // As on the site (who-is.ts): an error of Kinde's is a profile without an id.
  const profile = await kindeClient.getUserProfile(store);
  if (!profile?.id) throw new Error("Kinde gave a profile without an id");
  return { authUserId: profile.id };
};

/** The callback of the app's login: always back to the app, also after a fault. */
export const finishAppLogin = async (
  c: Context,
  { state, challenge }: AppLogin,
): Promise<Response> => {
  deleteCookie(c, LOGIN_COOKIE, { path: CALLBACK_PATH });
  c.header("Cache-Control", "no-store");
  const backToApp = (answer: { code: string } | { error: AppLoginError }) =>
    c.redirect(
      `${SITE_ORIGIN}/app/auth?${new URLSearchParams(answer).toString()}`,
    );
  try {
    const login = await authUserIdAfterCallback(new URL(c.req.url), state);
    return backToApp(
      "error" in login
        ? login
        : { code: createCode(login.authUserId, challenge) },
    );
  } catch (error) {
    console.error(
      `[auth] app sign-in not finished ${formatFields({ reason: signInFailureReason(error) })}`,
    );
    return backToApp({ error: "failed" });
  }
};

/**
 * The address that opens the app. The phone gives it to the app and nobody sees
 * this page, except when Android's browser wants a tap before it opens an app.
 * The button names our app: a browser does not open one for a link to the site
 * that it already shows.
 */
const authPage = (answer: string, isGood: boolean) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Wall Game</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:24px;background:#030819;color:#fff;font:18px system-ui,sans-serif}
p{margin:0}
a{padding:14px 24px;border-radius:8px;background:#f97316;color:#000;font-weight:700;text-decoration:none}
</style>
<p>${isGood ? "Almost done." : "Login did not finish."}</p>
<a href="intent://${new URL(SITE_ORIGIN).host}/app/auth?${answer}#Intent;scheme=https;package=io.wallgame.app;end">Open Wall Game</a>
</html>
`;

/** Ahead of registerAppBuildRoutes, which answers each other /app address. */
export const registerAppAuthPage = (app: Hono): void => {
  app.get("/app/auth", (c) => {
    // Only what has our own form gets into the page.
    const code = c.req.query("code") ?? "";
    const isGood = SECRET.test(code);
    const error: AppLoginError =
      c.req.query("error") === "deleted" ? "deleted" : "failed";
    return c.html(
      authPage(isGood ? `code=${code}` : `error=${error}`, isGood),
      200,
      {
        // "no-transform": Cloudflare puts nothing of its own into the page.
        "Cache-Control": "no-store, no-transform",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    );
  });
};
