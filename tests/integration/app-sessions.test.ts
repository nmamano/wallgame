/**
 * The phone app's sign-in (server/app-sessions.ts) through the real server: the
 * session token, its life, and the tickets for a game socket.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { eq } from "drizzle-orm";
import type { StartedTestContainer } from "testcontainers";
import type { TicketResponse } from "../../shared/contracts/app-session";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";

const APP = "capacitor://localhost";
const DAY_MS = 24 * 60 * 60 * 1000;
const NO_SUCH = "A".repeat(43);

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve>;
let sessions: typeof import("../../server/app-sessions");
let store: typeof import("../../server/games/store");
let db: typeof import("../../server/db").db;
let table: typeof import("../../server/db/schema/app-sessions").appSessionsTable;
let users: typeof import("../../server/db/schema/users").usersTable;
let logins: typeof import("../../server/db/schema/users").userAuthTable;
let ensureUserExists: typeof import("../../server/db/user-helpers").ensureUserExists;

let count = 0;
let authId: string;
let userId: number;
let token: string;

beforeAll(async () => {
  ({ container } = await setupEphemeralDb());
  sessions = await import("../../server/app-sessions");
  store = await import("../../server/games/store");
  ({ db } = await import("../../server/db"));
  ({ appSessionsTable: table } =
    await import("../../server/db/schema/app-sessions"));
  ({ usersTable: users, userAuthTable: logins } =
    await import("../../server/db/schema/users"));
  ({ ensureUserExists } = await import("../../server/db/user-helpers"));
  const { app, websocket } = (await import("../../server/app")).createApp();
  server = Bun.serve({ port: 0, fetch: app.fetch, websocket });
}, 120_000);
afterAll(async () => {
  await server.stop(true);
  await teardownEphemeralDb(container);
}, 60_000);

beforeEach(async () => {
  authId = `kinde-app-${++count}`;
  userId = await ensureUserExists({ id: authId });
  token = await sessions.createAppSession(userId);
});
afterEach(() => {
  setSystemTime();
});

const ask = (path: string, bearer?: string, method = "GET") =>
  fetch(new URL(path, server.url), {
    method,
    headers: {
      origin: APP,
      ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
    },
  });
const rows = () => db.select().from(table).where(eq(table.userId, userId));
const ticketFor = async (bearer: string) => {
  const response = await ask("/api/app/ticket", bearer, "POST");
  expect(response.status).toBe(200);
  return ((await response.json()) as TicketResponse).ticket;
};
/** Runs `use` while each question to the database fails. */
const withoutDatabase = async (use: () => Promise<void>) => {
  const spies = [
    spyOn(db, "select").mockImplementation(() => {
      throw new Error("no database");
    }),
    spyOn(console, "error").mockImplementation(() => undefined),
  ];
  try {
    await use();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
};

describe("a session", () => {
  test("is the player on every route, and only its hash is stored", async () => {
    const me = await ask("/api/me", token);
    expect([me.status, await me.json()]).toEqual([
      200,
      { user: { id: authId } },
    ]);
    expect((await ask("/api/settings", token)).status).toBe(200);
    expect((await ask("/api/puzzles", token)).status).toBe(200);
    expect(JSON.stringify(await rows())).not.toContain(token);
  });

  test("ends with the log-out, which always answers 204", async () => {
    const other = await sessions.createAppSession(userId);
    for (const ends of [token, token, NO_SUCH, "", undefined])
      expect((await ask("/api/app/logout", ends, "POST")).status).toBe(204);
    expect((await ask("/api/me", token)).status).toBe(401);
    expect((await ask("/api/me", other)).status).toBe(200);
  });

  test("ends 90 days after its last use, and use renews it once a day", async () => {
    const start = Date.now();
    const expiresIn = async () =>
      Math.round(((await rows())[0].expiresAt.getTime() - start) / DAY_MS);
    setSystemTime(start + 0.5 * DAY_MS);
    await sessions.userOfToken(token);
    expect(await expiresIn()).toBe(90);
    setSystemTime(start + 80 * DAY_MS);
    expect(await sessions.userOfToken(token)).toEqual({ id: authId });
    expect(await expiresIn()).toBe(170);
    setSystemTime(start + 170 * DAY_MS + 60_000);
    expect(await sessions.userOfToken(token)).toBeNull();
  });

  test("ends a year after the sign-in, however much it is used", async () => {
    const start = Date.now();
    for (let day = 60; day < 365; day += 60) {
      setSystemTime(start + day * DAY_MS);
      expect(await sessions.userOfToken(token)).toEqual({ id: authId });
    }
    setSystemTime(start + 364 * DAY_MS);
    expect(await sessions.userOfToken(token)).toEqual({ id: authId });
    setSystemTime(start + 365 * DAY_MS + 60_000);
    expect(await sessions.userOfToken(token)).toBeNull();
  });

  test("a renewal does not bring back what a log-out ended", async () => {
    setSystemTime(Date.now() + 10 * DAY_MS);
    // The log-out lands between the read and the renewal.
    const update = db.update.bind(db);
    const spy = spyOn(db, "update").mockImplementation(((
      ...args: Parameters<typeof update>
    ) => {
      const renewal = update(...args);
      return {
        set: (values: object) => ({
          where: async (condition: never) => {
            await sessions.endAppSession(token);
            await renewal.set(values).where(condition);
          },
        }),
      };
    }) as never);
    try {
      await sessions.userOfToken(token);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect(await rows()).toEqual([]);
  });

  test("a renewal that fails does not fail the request", async () => {
    setSystemTime(Date.now() + 10 * DAY_MS);
    const quiet = spyOn(console, "warn").mockImplementation(() => undefined);
    const spy = spyOn(db, "update").mockImplementation(() => {
      throw new Error("no database");
    });
    try {
      expect(await sessions.userOfToken(token)).toEqual({ id: authId });
      expect(quiet).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      quiet.mockRestore();
    }
  });

  test("a deleted account has none", async () => {
    await db
      .update(users)
      .set({ isDeleted: true })
      .where(eq(users.userId, userId));
    expect((await ask("/api/me", token)).status).toBe(401);
    expect((await ask("/api/puzzles", token)).status).toBe(401);
  });

  test("is the login at Kinde, also with a second one beside it", async () => {
    await db.insert(logins).values({
      userId,
      authProvider: "a-other",
      authUserId: `other-${authId}`,
    });
    expect(await sessions.userOfToken(token)).toEqual({ id: authId });
    await db.delete(logins).where(eq(logins.authUserId, authId));
    expect(await sessions.userOfToken(token)).toBeNull();
  });

  test("a new session clears the expired ones away", async () => {
    setSystemTime(Date.now() + 100 * DAY_MS);
    await sessions.createAppSession(userId);
    expect(await rows()).toHaveLength(1);
  });

  test("a fault of the database is a 5xx: no guest, and no 401", async () => {
    const ticket = await ticketFor(token);
    await withoutDatabase(async () => {
      for (const path of [
        "/api/me",
        "/api/settings",
        "/api/puzzles",
        "/ws/games/none",
      ])
        expect((await ask(path, token)).status).toBe(500);
      const socket = await ask(`/ws/games/none?ticket=${ticket}`);
      expect(socket.status).toBe(500);
      expect((await ask("/api/app/ticket", token, "POST")).status).toBe(500);
    });
    expect((await ask("/api/me", token)).status).toBe(200);
  });
});

describe("a ticket", () => {
  // A good ticket passes the door, and then there is no such game: 404.
  const use = async (ticket: string, origin = APP) =>
    (
      await fetch(new URL(`/ws/games/none?ticket=${ticket}`, server.url), {
        headers: { origin },
      })
    ).status;

  test("works once, also for two sockets at the same time", async () => {
    const ticket = await ticketFor(token);
    const both = await Promise.all([use(ticket), use(ticket)]);
    expect(both.sort()).toEqual([401, 404]);
    expect(await use(ticket)).toBe(401);
  });

  test("ends after 30 s, and with its session", async () => {
    const late = await ticketFor(token);
    setSystemTime(Date.now() + 31_000);
    expect(await use(late)).toBe(401);
    setSystemTime();
    const ended = await ticketFor(token);
    await ask("/api/app/logout", token, "POST");
    expect(await use(ended)).toBe(401);
  });

  test("a wrong one is refused, and the refusal names the game", async () => {
    const quiet = spyOn(console, "info").mockImplementation(() => undefined);
    const wrong = [await use(""), await use("x"), await use(NO_SUCH)];
    const lines = quiet.mock.calls.map(([line]) => String(line));
    quiet.mockRestore();
    expect(wrong).toEqual([401, 401, 401]);
    expect(lines.join("\n")).toContain("outcome=rejected-login");
  });

  test("needs a session", async () => {
    for (const bearer of [undefined, "", NO_SUCH])
      expect((await ask("/api/app/ticket", bearer, "POST")).status).toBe(401);
  });

  test("the sixth open one takes the place of the oldest", async () => {
    const tickets: string[] = [];
    for (let n = 0; n < 6; n++) tickets.push(await ticketFor(token));
    expect(await use(tickets[0])).toBe(401);
    for (const ticket of tickets.slice(1)) expect(await use(ticket)).toBe(404);
  });

  test("the limit is for each session: others lose none", async () => {
    const mine = await ticketFor(token);
    const other = await sessions.createAppSession(userId);
    for (let n = 0; n < 6; n++) await ticketFor(other);
    expect(await use(mine)).toBe(404);
  });

  test("a stranger's page does not use it up", async () => {
    const ticket = await ticketFor(token);
    expect(await use(ticket, "https://evil.example")).toBe(403);
    expect(await use(ticket)).toBe(404);
  });

  test("is no login for a request", async () => {
    const ticket = await ticketFor(token);
    const me = await ask(`/api/me?ticket=${ticket}`);
    expect(await me.json()).toEqual({ user: null });
    expect((await ask("/api/me", ticket)).status).toBe(401);
  });

  test("gives the player's seat to their account", async () => {
    const { session, hostSocketToken } = store.createGameSession({
      config: {
        timeControl: { initialSeconds: 180, incrementSeconds: 2 },
        rated: false,
        variant: "standard",
        boardWidth: 8,
        boardHeight: 8,
      } as never,
      matchType: "friend",
      hostDisplayName: "Guest",
    });
    const url = new URL(
      `/ws/games/${session.id}?token=${hostSocketToken}&ticket=${await ticketFor(token)}`,
      server.url,
    );
    url.protocol = "ws:";
    const options = { headers: { origin: APP } } as unknown as string[];
    const socket = new WebSocket(url, options);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () => reject(new Error("the socket did not open"));
    });
    socket.close();
    expect(store.getSession(session.id).players.host.authUserId).toBe(authId);
  });
});
