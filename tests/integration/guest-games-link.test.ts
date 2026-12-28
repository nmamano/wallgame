/**
 * After a sign-up, this browser's guest games move to the new account
 * (task B; Nil, 2026-11-22). POST /api/me/guest-games through the real app,
 * against a real Postgres.
 *
 * The server decides on the account, not on a cookie (2026-11-30): it links
 * only to an account younger than NEW_ACCOUNT_LINK_WINDOW_MS that has taken
 * no guest seat yet. So a sign-up links however it started (our sign-up link,
 * or Kinde's own "create account" link on the log-in page), and an existing
 * account never takes guest games.
 */

import { describe, it, beforeAll, afterAll, expect } from "bun:test";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import {
  LINK_GUEST_GAMES_COOKIE,
  NEW_ACCOUNT_LINK_WINDOW_MS,
} from "../../shared/contracts/user";

/** One browser per case, so the cases do not depend on their order. */
const BROWSER = "11111111-1111-4111-8111-111111111111";
const OTHER_BROWSER = "22222222-2222-4222-8222-222222222222";
const OLD_ACCOUNT_BROWSER = "33333333-3333-4333-8333-333333333333";
const KINDE_SIGNUP_BROWSER = "44444444-4444-4444-8444-444444444444";
const LATE_PAGE_BROWSER = "55555555-5555-4555-8555-555555555555";
/** The dev origin: outside production the site is the Vite server. */
const SITE_ORIGIN = "http://localhost:5173";

let container: StartedTestContainer | undefined;
let app: ReturnType<typeof import("../../server/app").createApp>["app"];
let db: typeof import("../../server/db").db;
let gamePlayersTable: typeof import("../../server/db/schema/game-players").gamePlayersTable;
let usersTable: typeof import("../../server/db/schema/users").usersTable;
let userAuthTable: typeof import("../../server/db/schema/users").userAuthTable;
let eq: typeof import("drizzle-orm").eq;

/** The account id of a seat, by game and player order. */
const seatUser = async (gameId: string, playerOrder: number) => {
  const rows = await db
    .select({
      userId: gamePlayersTable.userId,
      order: gamePlayersTable.playerOrder,
    })
    .from(gamePlayersTable)
    .where(eq(gamePlayersTable.gameId, gameId));
  return rows.find((row) => row.order === playerOrder)?.userId ?? null;
};

/**
 * POST /api/me/guest-games as the signed-in `user`. Its first signed-in
 * request makes the account row, as in production when the callback could
 * not read the profile; an account made earlier comes from `account()`.
 */
const link = (options: {
  user: string;
  anonymousId: string;
  origin?: string;
}) =>
  app.request("/api/me/guest-games", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: options.origin ?? SITE_ORIGIN,
      "x-test-user-id": options.user,
      cookie: `${LINK_GUEST_GAMES_COOKIE}=1`,
    },
    body: JSON.stringify({ anonymousId: options.anonymousId }),
  });

/** An account whose row was made `ageMs` ago. */
const account = async (authUserId: string, ageMs: number) => {
  const [user] = await db
    .insert(usersTable)
    .values({
      displayName: authUserId,
      capitalizedDisplayName: authUserId.toUpperCase(),
      authProvider: "test",
      createdAt: new Date(Date.now() - ageMs),
    })
    .returning({ userId: usersTable.userId });
  await db.insert(userAuthTable).values({
    userId: user.userId,
    authProvider: "test",
    authUserId,
  });
  return user.userId;
};

/** A finished game, started a day ago: before every account in this file. */
const game = async (
  gameId: string,
  seats: { anonymousId: string | null; userId?: number; bot?: boolean }[],
) => {
  const { gamesTable } = await import("../../server/db/schema/games");
  await db.insert(gamesTable).values({
    gameId,
    variant: "standard",
    timeControl: "rapid",
    rated: false,
    matchType: "friend",
    boardWidth: 8,
    boardHeight: 8,
    startedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    movesCount: 20,
  });
  await db.insert(gamePlayersTable).values(
    seats.map((seat, index) => ({
      gameId,
      playerOrder: index + 1,
      playerRole: index === 0 ? "host" : "joiner",
      playerConfigType: seat.bot ? "bot" : index === 0 ? "you" : "friend",
      displayName: seat.bot ? "Easy Bot" : "Guest Wallaby",
      userId: seat.userId ?? null,
      anonymousId: seat.anonymousId,
      outcomeRank: index + 1,
      outcomeReason: "capture",
    })),
  );
};

const vsBot = (anonymousId: string) => [
  { anonymousId },
  { anonymousId: null, bot: true },
];

beforeAll(async () => {
  process.env.KINDE_DOMAIN ??= "https://example.kinde.com";
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  container = (await setupEphemeralDb()).container;
  db = (await import("../../server/db")).db;
  ({ gamePlayersTable } = await import("../../server/db/schema/game-players"));
  ({ usersTable, userAuthTable } =
    await import("../../server/db/schema/users"));
  ({ eq } = await import("drizzle-orm"));
  app = (await import("../../server/app")).createApp().app;

  // A member who played on BROWSER earlier, signed in.
  const member = await account("auth-member", 30 * 24 * 60 * 60 * 1000);

  await game("guest-1", vsBot(BROWSER));
  await game("guest-2", vsBot(BROWSER));
  // The member's own game on BROWSER (never moved), against a guest on
  // OTHER_BROWSER.
  await game("member-1", [
    { anonymousId: BROWSER, userId: member },
    { anonymousId: OTHER_BROWSER },
  ]);
  await game("old-account-guest", vsBot(OLD_ACCOUNT_BROWSER));
  await game("kinde-signup-guest", vsBot(KINDE_SIGNUP_BROWSER));
  await game("late-page-guest", vsBot(LATE_PAGE_BROWSER));
}, 120_000);

afterAll(async () => {
  await teardownEphemeralDb(container);
}, 60_000);

describe("POST /api/me/guest-games", () => {
  it("refuses another origin and links nothing", async () => {
    const response = await link({
      user: "auth-new-account",
      anonymousId: BROWSER,
      origin: "https://evil.example",
    });
    expect(response.status).toBe(403);
    expect(await seatUser("guest-1", 1)).toBeNull();
  });

  it("refuses a request with no account", async () => {
    const response = await app.request("/api/me/guest-games", {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE_ORIGIN },
      body: JSON.stringify({ anonymousId: BROWSER }),
    });
    expect(response.status).toBe(401);
    expect(await seatUser("guest-1", 1)).toBeNull();
  });

  it("refuses an id that is not an anonymous id", async () => {
    const response = await link({
      user: "auth-new-account",
      anonymousId: "not-a-uuid",
    });
    expect(response.status).toBe(400);
  });

  it("moves this browser's guest seats to a new account, and the page asks no more", async () => {
    const response = await link({
      user: "auth-new-account",
      anonymousId: BROWSER,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ linked: 2, newAccount: true });
    expect(
      response.headers
        .getSetCookie()
        .some(
          (line) =>
            line.startsWith(`${LINK_GUEST_GAMES_COOKIE}=`) &&
            /max-age=0/i.test(line),
        ),
    ).toBe(true);

    const newAccount = await seatUser("guest-1", 1);
    expect(newAccount).not.toBeNull();
    expect(await seatUser("guest-2", 1)).toBe(newAccount);
    // Bot seats, other browsers and the member's seat stay as they were.
    expect(await seatUser("guest-1", 2)).toBeNull();
    expect(await seatUser("member-1", 2)).toBeNull();
    expect(await seatUser("member-1", 1)).not.toBe(newAccount);
  });

  it("never links twice: a second call links nothing, from this or another browser", async () => {
    const first = await seatUser("guest-1", 1);
    for (const anonymousId of [BROWSER, OTHER_BROWSER]) {
      const response = await link({ user: "auth-new-account", anonymousId });
      expect(await response.json()).toEqual({ linked: 0, newAccount: false });
    }
    expect(await seatUser("guest-1", 1)).toBe(first);
    expect(await seatUser("member-1", 2)).toBeNull();
  });

  it("a second sign-up on the same browser takes nothing from the first", async () => {
    const first = await seatUser("guest-1", 1);
    const response = await link({ user: "auth-second", anonymousId: BROWSER });
    expect(await response.json()).toEqual({ linked: 0, newAccount: true });
    expect(await seatUser("guest-1", 1)).toBe(first);
  });

  it("an account older than the window never takes guest games (a log-in)", async () => {
    await account("auth-old", NEW_ACCOUNT_LINK_WINDOW_MS + 60_000);
    const response = await link({
      user: "auth-old",
      anonymousId: OLD_ACCOUNT_BROWSER,
    });
    expect(await response.json()).toEqual({ linked: 0, newAccount: false });
    expect(await seatUser("old-account-guest", 1)).toBeNull();
  });

  it("a page that sends late, inside the window, still links", async () => {
    const late = await account(
      "auth-late-page",
      NEW_ACCOUNT_LINK_WINDOW_MS - 60_000,
    );
    const response = await link({
      user: "auth-late-page",
      anonymousId: LATE_PAGE_BROWSER,
    });
    expect(await response.json()).toEqual({ linked: 1, newAccount: true });
    expect(await seatUser("late-page-guest", 1)).toBe(late);
  });

  it("a sign-up from Kinde's own 'create account' link (the flow starts at /api/login) links", async () => {
    // The player clicks "Log in", then "Create account" on Kinde's page, so
    // /api/register is never called. /api/login must not stand in the way.
    const login = await app.request("/api/login");
    expect(login.status).toBe(302);
    expect(
      login.headers
        .getSetCookie()
        .some((line) => line.startsWith(`${LINK_GUEST_GAMES_COOKIE}=`)),
    ).toBe(false);

    const response = await link({
      user: "auth-kinde-signup",
      anonymousId: KINDE_SIGNUP_BROWSER,
    });
    expect(await response.json()).toEqual({ linked: 1, newAccount: true });
    expect(await seatUser("kinde-signup-guest", 1)).not.toBeNull();
  });
});
