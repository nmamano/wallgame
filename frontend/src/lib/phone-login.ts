/**
 * The login in the phone app: its own token in place of the site's cookies
 * (info/mobile-apps.md, section 1). Loaded only in the app, with its first request.
 *
 * The phone's side is the plugin "Login" (PhoneLogin.java, PhoneLogin.swift). It
 * opens the sign-in window and keeps the token where no backup takes it. What the
 * server says is in shared/contracts/app-session.ts.
 */
import { toast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import { holdAppRestart, whenRestartIsFree } from "@/lib/app-update";
import type { AuthAction } from "@/lib/auth-links";
import { markForGuestGames } from "@/lib/guest-games-mark";
import type { AppSessionResponse } from "../../../shared/contracts/app-session";

declare const Capacitor: {
  nativePromise(
    plugin: "Login",
    method: "open" | "readToken" | "storeToken" | "deleteToken",
    options: { url?: string; token?: string },
  ): Promise<{ token?: string } | undefined>;
  nativeCallback(
    plugin: "Login",
    method: "addListener",
    options: { eventName: "returned" },
    listener: (event: { url: string }) => void,
  ): unknown;
};

/** The server's form for a token and for a code. */
const SECRET = /^[\w-]{43}$/;

/** Null: a guest. Undefined: the phone has not told it yet. */
let token: string | null | undefined;
let reading: Promise<void> | undefined;

/**
 * Throws when the phone cannot read it now, for example an iPhone before its first
 * unlock. Then a request fails as without a network, and the next one reads again:
 * it must never go out as a guest's by mistake.
 */
const savedToken = async (): Promise<string | null> => {
  if (token === undefined) {
    reading ??= Capacitor.nativePromise("Login", "readToken", {})
      .then((saved) => {
        // A damaged one is none, or this phone could never play online again.
        token = SECRET.test(saved?.token ?? "") ? saved!.token : null;
      })
      .finally(() => (reading = undefined));
    await reading;
  }
  return token ?? null;
};

/** The page then loads again, so that nothing of this player stays on it. */
export const forgetToken = async (): Promise<void> => {
  token = null;
  await Capacitor.nativePromise("Login", "deleteToken", {});
};

/** For the next page, as this one goes away. */
const ENDED = "wall-game-app-login-ended";

/**
 * The server does not know this token any more: 90 days without use, one year, or
 * the account was deleted on another device. Not for a token that came after it.
 */
const endLogin = async (refused: string): Promise<void> => {
  if (token !== refused) return;
  await forgetToken();
  await whenRestartIsFree();
  sessionStorage.setItem(ENDED, "1");
  location.reload();
};

/**
 * fetch with the player's token, for the API client (api.ts). Only the answer of
 * /api/me can end a login: any other 401 only makes the app ask there.
 */
export const fetchWithLogin = async (
  address: string,
  init?: RequestInit,
): Promise<Response> => {
  const sent = await savedToken();
  if (sent === null) return fetch(address, init);
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${sent}`);
  const response = await fetch(address, { ...init, headers });
  if (response.status !== 401) return response;
  if (new URL(address).pathname !== api.me.$url().pathname) {
    void api.me.$get().catch(console.warn);
    return response;
  }
  void endLogin(sent).catch(console.warn);
  // As a guest now, or with the newer token.
  return fetchWithLogin(address, init);
};

/** A web view can wait a minute and more for a network that is almost gone. */
const inTime = <T>(work: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, fail) =>
      setTimeout(() => fail(new Error(`no answer in ${ms} ms`)), ms),
    ),
  ]);

/**
 * For one connect of a game's socket, as a web view sends no header with a socket.
 * Null for a guest. It throws when none came: that is a lost connection.
 */
export const socketTicket = async (): Promise<string | null> => {
  if ((await savedToken()) === null) return null;
  const response = await inTime(api.app.ticket.$post(), 10_000);
  if (!response.ok) throw new Error(`no ticket: status ${response.status}`);
  return (await response.json()).ticket;
};

/**
 * The sign-in that this app began. Android can end the app while the window is open,
 * and an update can restart the page, so it is not only in the memory.
 */
const BEGUN = "wall-game-app-login-begun";
interface BegunLogin {
  /** Proves to the server that this app began it. It goes nowhere else. */
  verifier: string;
  /** Where the player was. */
  page: string;
  time: number;
}
/** As long as the server's cookie for it. */
const BEGUN_LIMIT_MS = 24 * 60 * 60_000;

const takeBegunLogin = (): BegunLogin | null => {
  const saved = localStorage.getItem(BEGUN);
  localStorage.removeItem(BEGUN);
  const begun = saved === null ? null : (JSON.parse(saved) as BegunLogin);
  return begun && Date.now() - begun.time < BEGUN_LIMIT_MS ? begun : null;
};

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");

const sayNotFinished = (error: unknown) => {
  console.warn("the login did not finish", error);
  toast({ description: "Login did not finish. Please try again." });
};

let isOpening = false;

/** Opens the phone's sign-in window. `page`: where the player comes back to. */
export const signIn = async (
  action: AuthAction,
  page: string,
): Promise<void> => {
  // A second tap would open a second window.
  if (isOpening) return;
  isOpening = true;
  try {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const challenge = base64url(new Uint8Array(hash));
    const begun: BegunLogin = { verifier, page, time: Date.now() };
    localStorage.setItem(BEGUN, JSON.stringify(begun));
    const url = api.app.login.$url();
    url.search = new URLSearchParams({ action, challenge }).toString();
    await Capacitor.nativePromise("Login", "open", { url: url.toString() });
  } catch (error) {
    sayNotFinished(error);
  } finally {
    isOpening = false;
  }
};

/** The sign-in window came back, with `/app/auth?code=` or `?error=`. */
const finishSignIn = async (address: string): Promise<void> => {
  const begun = takeBegunLogin();
  // Not ours: somebody's link, which must not sign the player in to their account.
  if (!begun) return;
  const release = holdAppRestart("work");
  try {
    const answer = new URL(address).searchParams;
    const code = answer.get("code") ?? "";
    let isDeleted = answer.get("error") === "deleted";
    if (!isDeleted) {
      if (!SECRET.test(code)) throw new Error(answer.get("error") ?? "no code");
      const { verifier } = begun;
      const response = await inTime(
        api.app.session.$post({ json: { code, verifier } }),
        20_000,
      );
      isDeleted = response.status === 403;
      if (!isDeleted) {
        if (!response.ok) throw new Error(`status ${response.status}`);
        const session = (await response.json()) as AppSessionResponse;
        await Capacitor.nativePromise("Login", "storeToken", session);
        token = session.token;
        markForGuestGames();
      }
    }
    // A new page, as after the site's callback: this one is still the guest's.
    location.replace(isDeleted ? "/profile?deleted=wait" : begun.page);
  } catch (error) {
    release();
    sayNotFinished(error);
  }
};

/** Without a network too: then only the server keeps the session, until it ends. */
export const logOut = async (): Promise<void> => {
  const release = holdAppRestart("work");
  try {
    await inTime(api.app.logout.$post(), 5000).catch(console.warn);
    await forgetToken();
    location.assign("/");
  } catch (error) {
    release();
    throw error;
  }
};

/** Once, at the start of the page. The phone keeps the address until then. */
export const startPhoneLogin = (): void => {
  Capacitor.nativeCallback(
    "Login",
    "addListener",
    { eventName: "returned" },
    ({ url }) => void finishSignIn(url),
  );
  if (sessionStorage.getItem(ENDED) === null) return;
  sessionStorage.removeItem(ENDED);
  toast({ description: "You are logged out. Please log in again." });
};
