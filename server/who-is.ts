/** Who sends a request: the one place that answers it, for REST and sockets. */
import type { SessionManager } from "@kinde-oss/kinde-typescript-sdk";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { User } from "../shared/contracts/user";
import { isAppOrigin } from "./app-origins";
import { userOfTicket, userOfToken } from "./app-sessions";
import { isDeletedLogin } from "./deleted-logins";
import { kindeClient, sessionManager } from "./kinde";

/**
 * "rejected": the request brought a login of its own that is not good. It is
 * not a guest: a signed-in player would play as one without knowing it.
 */
export type WhoIs =
  | { kind: "user"; user: User }
  | { kind: "guest" }
  | { kind: "rejected" };

const GUEST: WhoIs = { kind: "guest" };

/**
 * The phone app's login, in place of the site's cookies. An empty header counts
 * too.
 */
export const bringsOwnLogin = (c: Context): boolean =>
  c.req.header("authorization") !== undefined;

/** The session token of the app, or "", which is never a good one. */
export const bearerToken = (c: Context): string =>
  /^Bearer (.+)$/i.exec(c.req.header("authorization") ?? "")?.[1] ?? "";

const userOrRejected = (user: User | null): WhoIs =>
  user && !isDeletedLogin(user.id)
    ? { kind: "user", user }
    : { kind: "rejected" };

/** In test mode, the x-test-user-id header names the user. */
const testUser = (c: Context): User | null => {
  if (process.env.NODE_ENV !== "test") return null;
  const id = c.req.header("x-test-user-id");
  return id ? { id } : null;
};

/** The login of this browser's token, when its account is deleted. */
export const deletedLoginOf = async (
  manager: SessionManager,
): Promise<string | null> => {
  const subject = await kindeClient.getClaimValue(manager, "sub");
  return typeof subject === "string" && isDeletedLogin(subject)
    ? subject
    : null;
};

const whoIsByCookies = async (c: Context): Promise<WhoIs> => {
  const manager = sessionManager(c);
  if (!(await kindeClient.isAuthenticated(manager))) return GUEST;
  // Before the profile: Kinde may have none for a login that it has deleted,
  // while the browser's token is good for up to a day more.
  if (await deletedLoginOf(manager)) {
    await manager.destroySession();
    return GUEST;
  }
  // The SDK does not look at the HTTP status, so an error of Kinde's comes back
  // as a profile without an id.
  const profile = await kindeClient.getUserProfile(manager);
  if (!profile?.id) throw new Error("Kinde gave a profile without an id");
  return { kind: "user", user: { id: profile.id } };
};

/**
 * Throws when it cannot find out: a fault is neither a guest nor a bad login.
 *
 * An answer that depends on it is only for this player and this moment. Without
 * the header, a browser can use a saved one again after "back", and shows a
 * signed-out player as signed in.
 */
export const whoIs = async (c: Context): Promise<WhoIs> => {
  c.header("Cache-Control", "no-store");
  const user = testUser(c);
  if (user) return isDeletedLogin(user.id) ? GUEST : { kind: "user", user };
  if (bringsOwnLogin(c))
    return userOrRejected(await userOfToken(bearerToken(c)));
  // From the app's pages, a cookie never counts.
  if (isAppOrigin(c.req.header("origin"))) return GUEST;
  return whoIsByCookies(c);
};

/**
 * whoIs for what a guest may do too. An expired or malformed cookie must not
 * break that, so with cookies a fault is a guest. With a login of its own it is
 * not: see WhoIs.
 *
 * It calls nothing downstream: a socket handshake must know the player before it
 * changes a seat, and must tell this fault from a later one of the database.
 */
export const whoIsOrGuest = async (c: Context): Promise<WhoIs> => {
  if (bringsOwnLogin(c)) return whoIs(c);
  try {
    return await whoIs(c);
  } catch (error) {
    console.warn("Optional auth check failed, proceeding as guest:", error);
    return GUEST;
  }
};

/** For a game socket: a ticket in its address decides alone, good or bad. */
export const whoIsOnSocket = async (c: Context): Promise<WhoIs> => {
  const ticket = c.req.query("ticket");
  return ticket === undefined
    ? whoIsOrGuest(c)
    : userOrRejected(await userOfTicket(ticket));
};

/** What the two middlewares put on the context, for a wrapper to type itself. */
export interface Env {
  Variables: {
    user?: User;
  };
}

/** For routes that need a signed-in player: 401 for anybody else. */
export const getUserMiddleware = createMiddleware<Env>(async (c, next) => {
  try {
    const who = await whoIs(c);
    if (who.kind !== "user") return c.json({ error: "Unauthorized" }, 401);
    c.set("user", who.user);
    await next();
  } catch (error) {
    console.error("getUserMiddleware:", error);
    return c.json({ error: "Internal Server Error" }, 500);
  }
});

/** For routes that a guest may use too: c.get("user") is undefined for one. */
export const getOptionalUserMiddleware = createMiddleware<Env>(
  async (c, next) => {
    const who = await whoIsOrGuest(c);
    if (who.kind === "rejected") return c.json({ error: "Unauthorized" }, 401);
    if (who.kind === "user") c.set("user", who.user);
    // Exactly once and outside any catch, so that a downstream failure reaches
    // the caller and nothing runs a second time (board 8649e958).
    await next();
  },
);
