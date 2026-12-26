/**
 * The phone app's sign-in. Its pages come from the phone itself, so the site's
 * cookies never reach us; the app keeps a session token instead and sends it as
 * "Authorization: Bearer" (info/mobile-apps.md, section 1).
 *
 * Nothing in production creates a session yet: the app's log-in is step 8.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import type { User } from "../shared/contracts/user";
import { db } from "./db";
import { appSessionsTable } from "./db/schema/app-sessions";
import { userAuthTable, usersTable } from "./db/schema/users";

const DAY_MS = 24 * 60 * 60 * 1000;
/** From the last use, to the day. */
export const SESSION_IDLE_MS = 90 * DAY_MS;
/** From the sign-in: use renews a session, also a thief's, but not for ever. */
export const SESSION_MAX_MS = 365 * DAY_MS;

const TICKET_MS = 30_000;
const MAX_OPEN_TICKETS_PER_SESSION = 5;

const newSecret = () => randomBytes(32).toString("base64url");
/** Anything else is refused before the database is asked. */
const SECRET = /^[\w-]{43}$/;
const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** The new session's token, which nobody can read again later. */
export const createAppSession = async (userId: number): Promise<string> => {
  const token = newSecret();
  const now = Date.now();
  await db
    .delete(appSessionsTable)
    .where(lte(appSessionsTable.expiresAt, new Date(now)));
  await db.insert(appSessionsTable).values({
    tokenHash: hashOf(token),
    userId,
    createdAt: new Date(now),
    expiresAt: new Date(now + SESSION_IDLE_MS),
  });
  return token;
};

export const endAppSession = async (token: string): Promise<void> => {
  if (!SECRET.test(token)) return;
  await db
    .delete(appSessionsTable)
    .where(eq(appSessionsTable.tokenHash, hashOf(token)));
};

/** Null when there is no such session. A fault of the database is thrown. */
const userOfSession = async (tokenHash: string): Promise<User | null> => {
  const now = Date.now();
  const isLive = and(
    eq(appSessionsTable.tokenHash, tokenHash),
    gt(appSessionsTable.expiresAt, new Date(now)),
  );
  const [session] = await db
    .select({
      id: userAuthTable.authUserId,
      createdAt: appSessionsTable.createdAt,
      expiresAt: appSessionsTable.expiresAt,
    })
    .from(appSessionsTable)
    .innerJoin(usersTable, eq(usersTable.userId, appSessionsTable.userId))
    .innerJoin(userAuthTable, eq(userAuthTable.userId, usersTable.userId))
    .where(
      and(
        isLive,
        eq(usersTable.isDeleted, false),
        eq(userAuthTable.authProvider, "kinde"),
      ),
    );
  if (!session) return null;

  const expiresAt = Math.min(
    now + SESSION_IDLE_MS,
    session.createdAt.getTime() + SESSION_MAX_MS,
  );
  // At most one write a day.
  if (expiresAt - session.expiresAt.getTime() >= DAY_MS) {
    try {
      // An update, so that it cannot bring back a session that a log-out ended
      // since the read above.
      await db
        .update(appSessionsTable)
        .set({ expiresAt: new Date(expiresAt) })
        .where(isLive);
    } catch (error) {
      console.warn("[app-sessions] could not renew a session", error);
    }
  }
  return { id: session.id };
};

export const userOfToken = async (token: string): Promise<User | null> =>
  SECRET.test(token) ? userOfSession(hashOf(token)) : null;

/**
 * Tickets: a web view cannot send the token with a socket, and an address gets
 * into logs. So the app asks for a ticket before each connect and puts that into
 * the address: for one use, for 30 s. In memory, as one process serves all.
 *
 * A ticket only names its session, and the session is read again when the ticket
 * is used. So a log-out ends the open tickets too.
 */
const openTickets = new Map<string, { tokenHash: string; expiresAt: number }>();

/** Null when the token has no session. */
export const createTicket = async (token: string): Promise<string | null> => {
  if (!(await userOfToken(token))) return null;
  const tokenHash = hashOf(token);
  const now = Date.now();
  // A Map keeps the order of insertion, so the oldest comes first.
  const own: string[] = [];
  for (const [ticket, open] of openTickets) {
    if (open.expiresAt <= now) openTickets.delete(ticket);
    else if (open.tokenHash === tokenHash) own.push(ticket);
  }
  // Drop the oldest and do not refuse the new one: a phone with a bad network
  // connects again and again.
  if (own.length >= MAX_OPEN_TICKETS_PER_SESSION) openTickets.delete(own[0]);
  const ticket = newSecret();
  openTickets.set(ticket, { tokenHash, expiresAt: now + TICKET_MS });
  return ticket;
};

/** Uses the ticket up. Null when it is not good. */
export const userOfTicket = async (ticket: string): Promise<User | null> => {
  const open = openTickets.get(ticket);
  // Before any await: two sockets cannot both use it.
  openTickets.delete(ticket);
  if (!open || open.expiresAt <= Date.now()) return null;
  return userOfSession(open.tokenHash);
};
