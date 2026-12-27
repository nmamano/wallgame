/**
 * The deletion of an account whose player sits in games: what the opponent
 * keeps, what a seat still says, and what happens in the same second.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { eq, sql } from "drizzle-orm";
import type { StartedTestContainer } from "testcontainers";
import postgres from "postgres";
import type { Move, PlayerId } from "../../shared/domain/game-types";
import { startFakeKinde } from "../fake-kinde";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";

const SITE = "http://localhost:5173";
const BROWSER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DELETED = "Deleted player";

let container: StartedTestContainer | undefined;
let kinde: ReturnType<typeof startFakeKinde>;
let server: ReturnType<typeof Bun.serve>;
let connectionUrl: string;
let db: typeof import("../../server/db").db;
let store: typeof import("../../server/games/store");
let deletion: typeof import("../../server/account-deletion");
let deletedLogins: typeof import("../../server/deleted-logins");
let persistCompletedGame: typeof import("../../server/games/persistence").persistCompletedGame;
let ensureUserExists: typeof import("../../server/db/user-helpers").ensureUserExists;
let table: typeof import("../../server/db/schema/account-deletions").accountDeletionsTable;

beforeAll(async () => {
  kinde = startFakeKinde();
  ({ container, connectionUrl } = await setupEphemeralDb());
  ({ db } = await import("../../server/db"));
  store = await import("../../server/games/store");
  const { app, websocket } = (await import("../../server/app")).createApp();
  server = Bun.serve({ port: 0, fetch: app.fetch, websocket });
  deletion = await import("../../server/account-deletion");
  deletedLogins = await import("../../server/deleted-logins");
  ({ persistCompletedGame } = await import("../../server/games/persistence"));
  ({ ensureUserExists } = await import("../../server/db/user-helpers"));
  ({ accountDeletionsTable: table } =
    await import("../../server/db/schema/account-deletions"));
}, 120_000);
afterAll(async () => {
  await server.stop(true);
  await kinde.stop();
  await teardownEphemeralDb(container);
}, 60_000);

let count = 0;
let victim: string;
let opponent: string;
let victimId: number;
let opponentId: number;
let quiet: { mockRestore: () => void }[];
beforeEach(async () => {
  kinde.reset();
  await db.delete(table);
  count += 1;
  victim = `kp_victim_${count}`;
  opponent = `kp_opponent_${count}`;
  victimId = await ensureUserExists({ id: victim });
  opponentId = await ensureUserExists({ id: opponent });
  quiet = (["error", "warn", "info", "log"] as const).map((level) =>
    spyOn(console, level).mockImplementation(() => undefined),
  );
});
afterEach(() => {
  for (const spy of quiet) spy.mockRestore();
});

const createGame = (
  matchType: "friend" | "matchmaking" = "friend",
  rated = true,
) =>
  store.createGameSession({
    config: {
      boardHeight: 3,
      boardWidth: 3,
      rated,
      variant: "standard",
      timeControl: {
        initialSeconds: 180,
        incrementSeconds: 0,
        preset: "blitz",
      },
    },
    matchType,
    hostDisplayName: "Victim_Name",
    hostIsPlayer1: true,
    hostAuthUserId: victim,
    hostAnonymousId: BROWSER,
  }).session;
const ratedGame = () => {
  const session = createGame();
  store.joinGameSession({
    id: session.id,
    displayName: "Opponent",
    authUserId: opponent,
  });
  return session;
};
const turn = (id: string, playerId: PlayerId, actions: Move["actions"]) =>
  store.applyPlayerMove({
    id,
    playerId,
    move: { actions },
    timestamp: Date.now(),
  });
/** Two moves: from here on the game counts. */
const play = (id: string) => {
  turn(id, 1, [
    { type: "mouse", target: [1, 0] },
    { type: "mouse", target: [1, 1] },
  ]);
  turn(id, 2, [
    { type: "wall", target: [2, 0], wallOrientation: "horizontal" },
    { type: "wall", target: [2, 1], wallOrientation: "horizontal" },
  ]);
};
/** The player walks into a loss: the opponent wins by a normal move. */
const lose = (id: string) =>
  turn(id, 1, [
    { type: "mouse", target: [0, 1] },
    { type: "mouse", target: [0, 2] },
  ]);

const savedSeats = (game: string) =>
  db.execute<Record<string, unknown>>(sql`
    SELECT display_name AS name, user_id AS id, anonymous_id AS browser,
      outcome_rank AS rank
    FROM game_players WHERE game_id = ${game} ORDER BY player_order`);
const deletedSeat = { name: DELETED, id: null, browser: null, rank: 2 };
const opponentSeat = () => ({
  name: "Opponent",
  id: opponentId,
  browser: null,
  rank: 1,
});
const opponentWins = async () => {
  const rows = await db.execute<{ wins: number }>(
    sql`SELECT record_wins AS wins FROM global_ratings WHERE user_id = ${opponentId}`,
  );
  return rows[0]?.wins ?? 0;
};
const isLive = (id: string) =>
  store.listLiveGames().some((game) => game.id === id);

const open = async (path: string, headers: Record<string, string> = {}) => {
  const url = new URL(path, server.url);
  url.protocol = "ws:";
  const options = { headers: { origin: SITE, ...headers } };
  const socket = new WebSocket(url, options as unknown as string[]);
  const messages: { type: string; [key: string]: unknown }[] = [];
  socket.onmessage = (event) =>
    messages.push(JSON.parse(String(event.data)) as (typeof messages)[number]);
  const closed = new Promise<number>((resolve) => {
    socket.onclose = (event) => resolve(event.code);
  });
  const opened = await new Promise<boolean>((resolve) => {
    socket.onopen = () => resolve(true);
    socket.onerror = () => resolve(false);
  });
  return { socket, messages, closed, opened };
};
const until = async (done: () => boolean) => {
  for (let n = 0; n < 200 && !done(); n++) await Bun.sleep(5);
  expect(done()).toBe(true);
};

describe("a running rated game", () => {
  test("is lost: the opponent gets the win, the rating and the record", async () => {
    const { id, players } = ratedGame();
    play(id);
    const mine = await open(
      `/ws/games/${id}?token=${players.host.socketToken}`,
    );
    const theirs = await open(
      `/ws/games/${id}?token=${players.joiner.socketToken}`,
    );
    const oldToken = players.host.socketToken;
    expect(await deletion.deleteAccount(victim)).toBe("deleted");

    expect([...(await savedSeats(id))]).toEqual([deletedSeat, opponentSeat()]);
    expect(await opponentWins()).toBe(1);
    expect(isLive(id)).toBe(false);
    // The page of the player stops, and cannot come back with its old token.
    expect(await mine.closed).toBe(4409);
    const again = await open(`/ws/games/${id}?token=${oldToken}`);
    expect([await again.closed, again.messages]).toEqual([4409, []]);
    // The opponent sees the end.
    await until(() =>
      theirs.messages.some((message) =>
        JSON.stringify(message).includes('"resignation"'),
      ),
    );
    // And the page does not keep the old name.
    const names = () => {
      const last = theirs.messages.findLast(
        ({ type }) => type === "match-status",
      );
      return JSON.stringify(last);
    };
    await until(() => names().includes(DELETED));
    expect(names()).not.toContain("Victim_Name");
    theirs.socket.close();
    const seat = store.getSession(id).players.host;
    expect([seat.displayName, seat.authUserId, seat.anonymousId]).toEqual([
      DELETED,
      undefined,
      undefined,
    ]);
  });

  test("a rating that fails keeps the account until it is written", async () => {
    const { id } = ratedGame();
    play(id);
    const real = db.transaction.bind(db);
    let calls = 0;
    // The first is the rating.
    const spy = spyOn(db, "transaction").mockImplementation(((
      ...args: Parameters<typeof real>
    ) =>
      ++calls === 1
        ? Promise.reject(new Error("no database"))
        : real(...args)) as typeof real);
    expect(await deletion.deleteAccount(victim)).toBe("finishing");
    spy.mockRestore();
    expect(await opponentWins()).toBe(0);
    expect(kinde.asked).toEqual([]);
    expect(store.getSession(id).players.host.authUserId).toBe(victim);
    // Marked, not cleaned: a rematch is refused also now.
    expect(store.offerRematch({ id, playerId: 1 })).toBe("unavailable");

    // The whole ending runs again, not only the rating.
    await deletion.sweepDeletions();
    expect(await opponentWins()).toBe(1);
    expect([...(await savedSeats(id))]).toEqual([deletedSeat, opponentSeat()]);
    expect(store.getSession(id).players.host.displayName).toBe(DELETED);
  });

  test("a game that is not stored keeps the account too", async () => {
    const { id } = ratedGame();
    play(id);
    const real = db.transaction.bind(db);
    let calls = 0;
    // The second is the game.
    const spy = spyOn(db, "transaction").mockImplementation(((
      ...args: Parameters<typeof real>
    ) =>
      ++calls === 2
        ? Promise.reject(new Error("no database"))
        : real(...args)) as typeof real);
    expect(await deletion.deleteAccount(victim)).toBe("finishing");
    spy.mockRestore();
    expect(await savedSeats(id)).toHaveLength(0);

    await deletion.sweepDeletions();
    expect([...(await savedSeats(id))]).toEqual([deletedSeat, opponentSeat()]);
    expect(await opponentWins()).toBe(1);
  });

  test("a save without an answer keeps the account too, and counts once", async () => {
    const { id } = ratedGame();
    play(id);
    const real = db.transaction.bind(db);
    const databaseIsBack = Promise.withResolvers<void>();
    let calls = 0;
    const spy = spyOn(db, "transaction").mockImplementation(((
      ...args: Parameters<typeof real>
    ) =>
      ++calls === 1
        ? databaseIsBack.promise.then(() => real(...args))
        : real(...args)) as typeof real);
    expect(await deletion.deleteAccount(victim)).toBe("finishing");
    expect(await opponentWins()).toBe(0);
    expect(store.getSession(id).players.host.authUserId).toBe(victim);

    // The late save and the second run of the ending go at the same time.
    databaseIsBack.resolve();
    await deletion.sweepDeletions();
    spy.mockRestore();
    expect(await opponentWins()).toBe(1);
    expect([...(await savedSeats(id))]).toEqual([deletedSeat, opponentSeat()]);
  }, 15_000);

  test("before both have moved it is aborted: no rating, no record", async () => {
    const { id } = ratedGame();
    expect(await deletion.deleteAccount(victim)).toBe("deleted");
    expect(store.getSession(id).gameState.result?.reason).toBe("aborted");
    expect(await opponentWins()).toBe(0);
    expect(await savedSeats(id)).toHaveLength(0);
  });
});

describe("other games", () => {
  test("a game that waits for an opponent is cancelled", async () => {
    const { id } = createGame("matchmaking");
    const waits = () =>
      store.listMatchmakingGames().some((game) => game.id === id);
    expect(waits()).toBe(true);
    await deletion.deleteAccount(victim);
    expect(waits()).toBe(false);
    expect(store.getSession(id).cancelled).toBe(true);
  });

  test("an open rematch offer ends, and no rematch can start", async () => {
    const { id } = ratedGame();
    play(id);
    lose(id);
    expect(store.offerRematch({ id, playerId: 1 })).toBe("offered");
    await deletion.deleteAccount(victim);
    expect(store.acceptRematch({ id, playerId: 2 })).toBeNull();
    expect(store.offerRematch({ id, playerId: 2 })).toBe("unavailable");
    expect(() => store.createRematchSession(id)).toThrow("deleted");
  });

  test("a rematch that has started ends like any other game", async () => {
    const { id } = ratedGame();
    play(id);
    lose(id);
    const next = store.createRematchSession(id).newSession;
    await deletion.deleteAccount(victim);
    expect(next.gameState.status).toBe("finished");
    expect(next.players.host.displayName).toBe(DELETED);
  });

  test("a spectator goes, and cannot chat under the old name", async () => {
    const guests = store.createGameSession({
      config: createGame().config,
      matchType: "friend",
      hostAuthUserId: opponent,
      hostDisplayName: "Opponent",
    }).session;
    store.joinGameSession({ id: guests.id, displayName: "x", authUserId: "z" });
    const { socket, closed } = await open(`/ws/games/${guests.id}`, {
      "x-test-user-id": victim,
    });
    expect(store.getSpectatorCount(guests.id)).toBe(1);
    await deletion.deleteAccount(victim);
    expect(await closed).toBe(1000);
    await until(() => store.getSpectatorCount(guests.id) === 0);
    socket.close();
  });

  test("a request that waited meanwhile gets no seat for the login", async () => {
    const waiting = store.createGameSession({
      config: createGame().config,
      matchType: "friend",
      hostAuthUserId: opponent,
      hostDisplayName: "Opponent",
    });
    await deletion.deleteAccount(victim);
    const { id } = waiting.session;
    expect(() => createGame()).toThrow(deletedLogins.DeletedLoginError);
    expect(() =>
      store.joinGameSession({ id, displayName: "x", authUserId: victim }),
    ).toThrow(deletedLogins.DeletedLoginError);
    const guest = store.createGameSession({
      config: { ...waiting.session.config, rated: false },
      matchType: "friend",
    });
    expect(
      store.reconcileAuthenticatedSeat({
        id: guest.session.id,
        credential: guest.hostSocketToken,
        credentialKind: "socket",
        authUserId: victim,
        displayName: "Victim_Name",
      }).kind,
    ).toBe("account-deleted");
  });
});

describe("no game is deleted (Nil, 2026-12-26)", () => {
  const botGame = () => {
    const { id } = createGame("friend", false);
    store.joinGameSession({ id, displayName: "Bot" });
    store.setBotCompositeId(id, "joiner", "client:bot", "requester");
    return store.getSession(id);
  };
  /** Each game with its moves and its seats, without who sat there. */
  const stored = async () => [
    ...(await db.execute<{ id: string; moves: string[]; seats: unknown[] }>(sql`
      SELECT g.game_id AS id, to_jsonb(g) AS game, d.moves,
        to_jsonb(d) AS details,
        (SELECT jsonb_agg(to_jsonb(p) - 'display_name' - 'user_id' - 'anonymous_id'
            ORDER BY p.player_order)
          FROM game_players p WHERE p.game_id = g.game_id) AS seats
      FROM games g LEFT JOIN game_details d USING (game_id)
      ORDER BY g.game_id`)),
  ];

  test("stored games keep every seat and move, and running ones are stored", async () => {
    const over = [ratedGame(), botGame()];
    for (const { id } of over) {
      play(id);
      lose(id);
      await store.processRatingUpdate(id);
      await persistCompletedGame(store.getSession(id));
    }
    const running = [ratedGame(), botGame()];
    for (const { id } of running) play(id);
    const before = await stored();
    const ids = before.map(({ id }) => id);
    for (const { id } of over) expect(ids).toContain(id);

    expect(await deletion.deleteAccount(victim)).toBe("deleted");

    const after = await stored();
    expect(after.filter(({ id }) => ids.includes(id))).toEqual(before);
    const added = after.filter(({ id }) => !ids.includes(id));
    expect(added.map(({ id }) => id).sort()).toEqual(
      running.map(({ id }) => id).sort(),
    );
    for (const { moves, seats } of added) {
      expect(moves).toHaveLength(2);
      expect(seats).toHaveLength(2);
    }
    for (const { id } of [...over, ...running])
      expect((await savedSeats(id))[0]).toEqual(deletedSeat);
  });
});

describe("in the same second", () => {
  /** Another connection does this to the account, and waits with the commit. */
  const holdAccount = async (statement: string) => {
    const other = postgres(connectionUrl, { max: 1 });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const done = other.begin(async (tx) => {
      await tx.unsafe(
        statement.replace("VICTIM", `users WHERE user_id = ${victimId}`),
      );
      locked();
      await released;
    });
    await isLocked;
    return async () => {
      release();
      await done;
      await other.end();
    };
  };

  test("a game that is being saved: the deletion waits, and finds it", async () => {
    const { id } = ratedGame();
    play(id);
    lose(id);
    const release = await holdAccount("SELECT 1 FROM VICTIM FOR KEY SHARE");
    const saved = persistCompletedGame(store.getSession(id));
    const deleted = deletion.deleteAccount(victim);
    await Bun.sleep(100);
    const [{ n }] = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM users WHERE user_id = ${victimId}`,
    );
    expect(n).toBe(1);
    await release();
    await saved;
    expect(await deleted).toBe("deleted");
    expect([...(await savedSeats(id))]).toEqual([deletedSeat, opponentSeat()]);
    expect(await opponentWins()).toBe(1);
  });

  test("the account goes while a save waits: the game is still saved", async () => {
    const { id } = ratedGame();
    play(id);
    lose(id);
    // The order is committed, the account goes, and the seat is not clean yet.
    await db.insert(table).values({
      userId: victimId,
      authUserId: victim,
      requestedAt: new Date(),
    });
    const release = await holdAccount("DELETE FROM VICTIM");
    const saved = persistCompletedGame(store.getSession(id));
    await Bun.sleep(50);
    await release();
    await saved;
    await deletion.sweepDeletions();
    expect([...(await savedSeats(id))]).toEqual([deletedSeat, opponentSeat()]);
  });

  // A deadlock would answer "finishing" for one of them.
  test("many at once: no deadlock, no lost game, no lost rating", async () => {
    const rounds = Array.from({ length: 12 }, (_, n) => n);
    const logins = rounds.map((n) => `kp_many_${count}_${n}`);
    await Promise.all(logins.map((id) => ensureUserExists({ id })));
    // Everybody played in the same browser, also signed out.
    await db.execute(sql`
      INSERT INTO games (game_id, variant, time_control, rated, match_type,
        board_width, board_height, started_at)
      SELECT 'g' || n, 'standard', 'blitz', false, 'friend', 8, 8, now()
      FROM generate_series(1, 30) n`);
    await db.execute(sql`
      INSERT INTO game_players (game_id, player_order, player_role,
        player_config_type, display_name, anonymous_id, outcome_rank, outcome_reason)
      SELECT 'g' || n, 1, 'host', 'you', 'Guest Otter', ${BROWSER}, 1, 'capture'
      FROM generate_series(1, 30) n`);
    const games = logins.map((login) => {
      const { session } = store.createGameSession({
        config: createGame().config,
        matchType: "friend",
        hostDisplayName: "Many",
        hostIsPlayer1: true,
        hostAuthUserId: login,
        hostAnonymousId: BROWSER,
      });
      store.joinGameSession({
        id: session.id,
        displayName: "Opponent",
        authUserId: opponent,
      });
      play(session.id);
      if (session.id < "V") lose(session.id);
      return session.id;
    });
    const results = await Promise.all([
      ...logins.map((login) => deletion.deleteAccount(login)),
      ...games.map(async (id) => {
        const session = store.getSession(id);
        await store.processRatingUpdate(id);
        await persistCompletedGame(session);
      }),
    ]);
    await deletion.sweepDeletions();
    expect(results.slice(0, logins.length)).toEqual(
      logins.map(() => "deleted"),
    );
    for (const id of games)
      expect([...(await savedSeats(id))]).toEqual([
        deletedSeat,
        opponentSeat(),
      ]);
    expect(await opponentWins()).toBe(logins.length);
    const left = await db.execute(
      sql`SELECT 1 FROM game_players WHERE anonymous_id = ${BROWSER}`,
    );
    expect(left).toHaveLength(0);
    expect(
      await db.select().from(table).where(eq(table.userId, victimId)),
    ).toEqual([]);
  }, 30_000);
});
