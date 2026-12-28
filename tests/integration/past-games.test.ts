/**
 * Integration tests for past games persistence and replay.
 *
 * Uses Testcontainers to spin up an ephemeral PostgreSQL database.
 * No manual database setup required - just Docker.
 */

import {
  describe,
  it,
  beforeAll,
  afterAll,
  beforeEach,
  expect,
} from "bun:test";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import type {
  Move,
  PlayerAppearance,
  PlayerId,
} from "../../shared/domain/game-types";
import type {
  PastGamesActivityResponse,
  PastGamesResponse,
  ResolveGameAccessResponse,
} from "../../shared/contracts/games";
import { PAST_GAMES_ACTIVITY_DAYS } from "../../shared/domain/past-games";
import type { PartialGameConfiguration } from "../../server/games/store";

// ================================
// --- Test Harness ---
// ================================

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve> | null = null;
let baseUrl: string;

let db: typeof import("../../server/db").db;
let createApp: typeof import("../../server/app").createApp;
let createGameSession: typeof import("../../server/games/store").createGameSession;
let joinGameSession: typeof import("../../server/games/store").joinGameSession;
let applyPlayerMove: typeof import("../../server/games/store").applyPlayerMove;
let resignGame: typeof import("../../server/games/store").resignGame;
let acceptDraw: typeof import("../../server/games/store").acceptDraw;
let offerDraw: typeof import("../../server/games/store").offerDraw;
let persistCompletedGame: typeof import("../../server/games/persistence").persistCompletedGame;
let gamesTable: typeof import("../../server/db/schema/games").gamesTable;
let savedPuzzlesTable: typeof import("../../server/db/schema/saved-puzzles").savedPuzzlesTable;
let gamePlayersTable: typeof import("../../server/db/schema/game-players").gamePlayersTable;
let usersTable: typeof import("../../server/db/schema/users").usersTable;
let userAuthTable: typeof import("../../server/db/schema/users").userAuthTable;
let eq: typeof import("drizzle-orm").eq;
let and: typeof import("drizzle-orm").and;

async function importServerModules() {
  const dbModule = await import("../../server/db");
  const serverModule = await import("../../server/app");
  const storeModule = await import("../../server/games/store");
  const persistenceModule = await import("../../server/games/persistence");
  const gamesSchemaModule = await import("../../server/db/schema/games");
  const gamePlayersSchemaModule =
    await import("../../server/db/schema/game-players");
  const usersSchemaModule = await import("../../server/db/schema/users");
  const savedPuzzlesSchemaModule =
    await import("../../server/db/schema/saved-puzzles");
  const drizzleOrm = await import("drizzle-orm");

  db = dbModule.db;
  createApp = serverModule.createApp;
  createGameSession = storeModule.createGameSession;
  joinGameSession = storeModule.joinGameSession;
  applyPlayerMove = storeModule.applyPlayerMove;
  resignGame = storeModule.resignGame;
  acceptDraw = storeModule.acceptDraw;
  offerDraw = storeModule.offerDraw;
  persistCompletedGame = persistenceModule.persistCompletedGame;
  gamesTable = gamesSchemaModule.gamesTable;
  gamePlayersTable = gamePlayersSchemaModule.gamePlayersTable;
  savedPuzzlesTable = savedPuzzlesSchemaModule.savedPuzzlesTable;
  usersTable = usersSchemaModule.usersTable;
  userAuthTable = usersSchemaModule.userAuthTable;
  eq = drizzleOrm.eq;
  and = drizzleOrm.and;
}

function startTestServer() {
  const { app, websocket } = createApp();
  server = Bun.serve({
    fetch: app.fetch,
    websocket,
    port: 0,
  });
  baseUrl = `http://localhost:${server.port}`;
}

async function stopTestServer() {
  if (server) {
    await server.stop(true);
  }
}

// ================================
// --- Helpers ---
// ================================

const seededUserIds: number[] = [];

async function seedUser(args: {
  authUserId: string;
  displayName: string;
  capitalizedDisplayName: string;
}): Promise<number> {
  const [user] = await db
    .insert(usersTable)
    .values({
      displayName: args.displayName,
      capitalizedDisplayName: args.capitalizedDisplayName,
      authProvider: "test",
    })
    .returning({ userId: usersTable.userId });

  await db.insert(userAuthTable).values({
    userId: user.userId,
    authProvider: "test",
    authUserId: args.authUserId,
  });

  seededUserIds.push(user.userId);
  return user.userId;
}

async function cleanupUsers(): Promise<void> {
  // A no-op when the container never started: beforeAll threw before this
  // handle was assigned, and a TypeError from here would name teardown, which
  // is not what failed. Same convention as teardownEphemeralDb. Board 04a59d77.
  if (!db) return;

  await db.delete(gamesTable);
  for (const userId of seededUserIds) {
    await db.delete(usersTable).where(eq(usersTable.userId, userId));
  }
  seededUserIds.length = 0;
}

const buildOpeningMove = (
  config: PartialGameConfiguration,
  playerId: PlayerId,
): Move => {
  const rows = config.boardHeight;
  const cols = config.boardWidth;
  const isClassic = config.variant === "classic";
  const includeMouse = !isClassic;

  if (playerId === 1) {
    // P1 cat starts at (0, 0) for all variants
    return {
      actions: includeMouse
        ? [
            { type: "cat", target: [0, 1] },
            { type: "mouse", target: [rows - 2, 0] },
          ]
        : [{ type: "cat", target: [0, 1] }],
    };
  }

  // P2 cat starts at (0, cols-1) for all variants
  // Classic doesn't have mouse moves
  return {
    actions: includeMouse
      ? [
          { type: "cat", target: [0, cols - 2] },
          { type: "mouse", target: [rows - 2, cols - 1] },
        ]
      : [{ type: "cat", target: [0, cols - 2] }],
  };
};

async function createCompletedGame(args: {
  config: PartialGameConfiguration;
  hostDisplayName?: string;
  joinerDisplayName?: string;
  hostAuthUserId?: string;
  joinerAuthUserId?: string;
  hostAppearance?: PlayerAppearance;
  joinerAppearance?: PlayerAppearance;
  startedAt?: number;
}): Promise<string> {
  const { session } = createGameSession({
    config: args.config,
    matchType: "friend",
    hostDisplayName: args.hostDisplayName ?? "host",
    hostIsPlayer1: true,
    hostAuthUserId: args.hostAuthUserId,
    hostAppearance: args.hostAppearance,
  });

  joinGameSession({
    id: session.id,
    displayName: args.joinerDisplayName ?? "joiner",
    authUserId: args.joinerAuthUserId,
    appearance: args.joinerAppearance,
  });

  const startTimestamp = args.startedAt ?? Date.now();

  applyPlayerMove({
    id: session.id,
    playerId: 1,
    move: buildOpeningMove(args.config, 1),
    timestamp: startTimestamp,
  });

  applyPlayerMove({
    id: session.id,
    playerId: 2,
    move: buildOpeningMove(args.config, 2),
    timestamp: startTimestamp + 1000,
  });

  resignGame({
    id: session.id,
    playerId: 1,
    timestamp: startTimestamp + 2000,
    cause: "player",
  });

  await persistCompletedGame(session);
  return session.id;
}

// ================================
// --- Test Setup ---
// ================================

beforeAll(async () => {
  const handle = await setupEphemeralDb();
  container = handle.container;
  await importServerModules();
  startTestServer();
}, 120_000);

beforeEach(async () => {
  await db.delete(gamesTable);
});

afterAll(async () => {
  await cleanupUsers();
  await stopTestServer();
  await teardownEphemeralDb(container);
}, 60_000);

// ================================
// --- Tests ---
// ================================

describe("past games persistence", () => {
  it("keeps saved games replayable after releasing their live session", async () => {
    const id = await createCompletedGame({
      config: {
        boardWidth: 8,
        boardHeight: 8,
        variant: "standard",
        rated: false,
        timeControl: {
          initialSeconds: 120,
          incrementSeconds: 0,
          preset: "rapid",
        },
      },
    });
    const store = await import("../../server/games/store");
    const session = store.getSession(id);
    const expectedMoves = session.gameState.moveCount;
    expect(
      await store.releaseEndedSessions({
        now: session.updatedAt + store.ENDED_SESSION_RETENTION_MS,
        hasConnections: (gameId) => gameId !== id,
        finalize: async (ended) => {
          await store.processRatingUpdate(ended.id);
          await persistCompletedGame(ended);
        },
        onError: (_gameId, error) => {
          throw error;
        },
      }),
    ).toBe(1);
    expect(() => store.getSession(id)).toThrow();
    const response = await fetch(`${baseUrl}/api/games/${id}`);
    expect(response.status).toBe(200);
    const replay = (await response.json()) as ResolveGameAccessResponse;
    expect(replay.kind).toBe("replay");
    if (replay.kind !== "replay") throw new Error("Expected persisted replay");
    expect(replay.state.moveCount).toBe(expectedMoves);
    const rows = await db
      .select()
      .from(gamesTable)
      .where(eq(gamesTable.gameId, id));
    expect(rows).toHaveLength(1);
  });

  it("serves replay data from the DB and increments views", async () => {
    const config: PartialGameConfiguration = {
      timeControl: {
        initialSeconds: 120,
        incrementSeconds: 0,
        preset: "rapid",
      },
      variant: "standard",
      rated: false,
      boardWidth: 6,
      boardHeight: 6,
    };

    const hostAppearance = {
      pawnColor: "green",
    };
    const joinerAppearance = {
      pawnColor: "blue",
    };
    const gameId = await createCompletedGame({
      config,
      hostAppearance,
      joinerAppearance,
      startedAt: Date.now() - 5000,
    });

    const [initialRow] = await db
      .select({ views: gamesTable.views })
      .from(gamesTable)
      .where(eq(gamesTable.gameId, gameId))
      .limit(1);
    expect(initialRow?.views).toBe(0);

    const res = await fetch(`${baseUrl}/api/games/${gameId}`);
    expect(res.status).toBe(200);
    const replay = (await res.json()) as ResolveGameAccessResponse;
    expect(replay.kind).toBe("replay");
    if (replay.kind !== "replay") {
      throw new Error("Expected replay response");
    }
    expect(replay.state.moveCount).toBe(2);
    expect(replay.views).toBe(1);
    expect(replay.matchStatus.players[0]?.appearance).toEqual(hostAppearance);
    expect(replay.matchStatus.players[1]?.appearance).toEqual(joinerAppearance);

    const [afterFirstView] = await db
      .select({ views: gamesTable.views })
      .from(gamesTable)
      .where(eq(gamesTable.gameId, gameId))
      .limit(1);
    expect(afterFirstView?.views).toBe(1);

    const res2 = await fetch(`${baseUrl}/api/games/${gameId}`);
    expect(res2.status).toBe(200);
    const replay2 = (await res2.json()) as ResolveGameAccessResponse;
    expect(replay2.kind).toBe("replay");
    if (replay2.kind !== "replay") {
      throw new Error("Expected replay response");
    }
    expect(replay2.views).toBe(2);
  });

  for (const variant of ["standard", "classic"] as const) {
    it(`persists ${variant} Random Start and its exact initial state for replay`, async () => {
      const config: PartialGameConfiguration = {
        timeControl: {
          initialSeconds: 120,
          incrementSeconds: 0,
          preset: "rapid",
        },
        variant,
        randomStart: true,
        rated: false,
        boardWidth: 12,
        boardHeight: 10,
      };

      const { session } = createGameSession({
        config,
        matchType: "friend",
        hostDisplayName: "host",
        hostIsPlayer1: true,
      });

      joinGameSession({
        id: session.id,
        displayName: "joiner",
      });

      const initialState = session.gameState.getInitialState();
      expect(initialState.walls.length).toBeGreaterThan(0);
      expect(initialState.walls.every((wall) => wall.playerId == null)).toBe(
        true,
      );

      const passMove: Move = { actions: [] };
      const startTimestamp = Date.now();

      applyPlayerMove({
        id: session.id,
        playerId: 1,
        move: passMove,
        timestamp: startTimestamp,
      });

      applyPlayerMove({
        id: session.id,
        playerId: 2,
        move: passMove,
        timestamp: startTimestamp + 1000,
      });

      offerDraw({ id: session.id, playerId: 2 });
      acceptDraw({
        id: session.id,
        playerId: 1,
      });

      await persistCompletedGame(session);

      const res = await fetch(
        `${baseUrl}/api/games/past?variant=${variant}&page=1&pageSize=1`,
      );
      expect(res.status).toBe(200);
      const pastGames = (await res.json()) as PastGamesResponse;
      expect(pastGames.games.length).toBe(1);
      expect(pastGames.games[0]?.gameId).toBe(session.id);
      expect(pastGames.games[0]?.variant).toBe(variant);
      expect(pastGames.games[0]?.randomStart).toBe(true);

      const replayRes = await fetch(`${baseUrl}/api/games/${session.id}`);
      expect(replayRes.status).toBe(200);
      const replay = (await replayRes.json()) as ResolveGameAccessResponse;
      expect(replay.kind).toBe("replay");
      if (replay.kind !== "replay") {
        throw new Error("Expected replay response");
      }

      expect(replay.state.config.variant).toBe(variant);
      expect(replay.state.config.randomStart).toBe(true);
      expect(replay.state.initialState).toEqual(initialState);
      expect(
        replay.state.initialState.walls.every((wall) => wall.playerId == null),
      ).toBe(true);
    });
  }

  it("filters and paginates past games", async () => {
    const alphaAuth = "auth-alpha";
    const betaAuth = "auth-beta";

    await seedUser({
      authUserId: alphaAuth,
      displayName: "alpha",
      capitalizedDisplayName: "Alpha",
    });
    await seedUser({
      authUserId: betaAuth,
      displayName: "beta",
      capitalizedDisplayName: "Beta",
    });

    const baseTime = Date.now() - 20_000;

    const gameA = await createCompletedGame({
      config: {
        timeControl: {
          initialSeconds: 180,
          incrementSeconds: 2,
          preset: "rapid",
        },
        variant: "standard",
        rated: true,
        boardWidth: 9,
        boardHeight: 9,
      },
      hostAuthUserId: alphaAuth,
      joinerAuthUserId: betaAuth,
      hostDisplayName: "alpha",
      joinerDisplayName: "beta",
      startedAt: baseTime,
    });

    const gameB = await createCompletedGame({
      config: {
        timeControl: {
          initialSeconds: 90,
          incrementSeconds: 1,
          preset: "blitz",
        },
        variant: "classic",
        rated: false,
        boardWidth: 6,
        boardHeight: 6,
      },
      hostAuthUserId: alphaAuth,
      hostDisplayName: "alpha",
      startedAt: baseTime + 1000,
    });

    // Historical custom bots used this stored value before all bots converged
    // on the current "bot" value. Past Games must still identify those rows.
    await db
      .update(gamePlayersTable)
      .set({ playerConfigType: "custom bot" })
      .where(
        and(
          eq(gamePlayersTable.gameId, gameB),
          eq(gamePlayersTable.playerOrder, 2),
        ),
      );

    const gameC = await createCompletedGame({
      config: {
        timeControl: {
          initialSeconds: 60,
          incrementSeconds: 0,
          preset: "bullet",
        },
        variant: "standard",
        rated: false,
        boardWidth: 10,
        boardHeight: 10,
      },
      hostAuthUserId: betaAuth,
      hostDisplayName: "beta",
      startedAt: baseTime + 2000,
    });

    const res = await fetch(
      `${baseUrl}/api/games/past?variant=standard&page=1&pageSize=1`,
    );
    expect(res.status).toBe(200);
    const standardPage1 = (await res.json()) as PastGamesResponse;
    expect(standardPage1.games.length).toBe(1);
    expect(standardPage1.games[0]?.gameId).toBe(gameC);
    expect(
      standardPage1.games[0]?.players.map((player) => player.playerKind),
    ).toEqual(["member", "guest"]);
    expect(standardPage1.hasMore).toBe(true);

    const resPage2 = await fetch(
      `${baseUrl}/api/games/past?variant=standard&page=2&pageSize=1`,
    );
    expect(resPage2.status).toBe(200);
    const standardPage2 = (await resPage2.json()) as PastGamesResponse;
    expect(standardPage2.games.length).toBe(1);
    expect(standardPage2.games[0]?.gameId).toBe(gameA);
    expect(standardPage2.hasMore).toBe(false);

    const resPlayer = await fetch(
      `${baseUrl}/api/games/past?player1=alpha&page=1&pageSize=10`,
    );
    expect(resPlayer.status).toBe(200);
    const alphaGames = (await resPlayer.json()) as PastGamesResponse;
    const alphaIds = alphaGames.games.map((game) => game.gameId).sort();
    expect(alphaIds).toEqual([gameA, gameB].sort());
    const identityGame = alphaGames.games.find((game) => game.gameId === gameB);
    expect(identityGame?.players.map((player) => player.playerKind)).toEqual([
      "member",
      "bot",
    ]);

    const resBoard = await fetch(
      `${baseUrl}/api/games/past?boardSize=small&page=1&pageSize=10`,
    );
    expect(resBoard.status).toBe(200);
    const smallBoardGames = (await resBoard.json()) as PastGamesResponse;
    expect(smallBoardGames.games.length).toBe(1);
    expect(smallBoardGames.games[0]?.gameId).toBe(gameB);

    const resBoardMedium = await fetch(
      `${baseUrl}/api/games/past?boardSize=medium&page=1&pageSize=10`,
    );
    expect(resBoardMedium.status).toBe(200);
    const mediumBoardGames = (await resBoardMedium.json()) as PastGamesResponse;
    expect(mediumBoardGames.games.length).toBe(1);
    expect(mediumBoardGames.games[0]?.gameId).toBe(gameA);

    const resBoardLarge = await fetch(
      `${baseUrl}/api/games/past?boardSize=large&page=1&pageSize=10`,
    );
    expect(resBoardLarge.status).toBe(200);
    const largeBoardGames = (await resBoardLarge.json()) as PastGamesResponse;
    expect(largeBoardGames.games.length).toBe(1);
    expect(largeBoardGames.games[0]?.gameId).toBe(gameC);
  });
});

describe("past games by rating", () => {
  /** The 32-bit column cannot hold it, and the filter must take it. */
  const HUGE = Number.MAX_SAFE_INTEGER;

  it("takes a minimum alone, a maximum alone, or both, of any size", async () => {
    const config = {
      timeControl: {
        initialSeconds: 180,
        incrementSeconds: 2,
        preset: "rapid",
      },
      variant: "standard",
      rated: false,
      boardWidth: 9,
      boardHeight: 9,
    } satisfies PartialGameConfiguration;
    const ratings = async (gameId: string, one: number, two: number | null) => {
      for (const [playerOrder, ratingAtStart] of [
        [1, one],
        [2, two],
      ] as const) {
        await db
          .update(gamePlayersTable)
          .set({ ratingAtStart })
          .where(
            and(
              eq(gamePlayersTable.gameId, gameId),
              eq(gamePlayersTable.playerOrder, playerOrder),
            ),
          );
      }
    };
    const low = await createCompletedGame({ config });
    await ratings(low, 1200, null);
    // No single player of this game is between 1300 and 1900.
    const wide = await createCompletedGame({ config });
    await ratings(wide, 1000, 2000);
    const unrated = await createCompletedGame({ config });
    await db
      .update(gamePlayersTable)
      .set({ ratingAtStart: null })
      .where(eq(gamePlayersTable.gameId, unrated));

    const cases: [query: string, expected: string[]][] = [
      ["minElo=2", [low, wide]],
      ["minElo=20", [low, wide]],
      ["minElo=200", [low, wide]],
      ["minElo=2000", [wide]],
      ["minElo=2001", []],
      ["maxElo=1100", [wide]],
      ["maxElo=1200", [low, wide]],
      ["maxElo=0", []],
      ["minElo=1300&maxElo=1900", []],
      ["minElo=1100&maxElo=1900", [low]],
      [`minElo=${HUGE}`, []],
      [`maxElo=${HUGE}`, [low, wide]],
      ["minElo=2147483648", []],
      ["maxElo=2147483648", [low, wide]],
      ["", [low, wide, unrated]],
    ];
    for (const [query, expected] of cases) {
      const list = await fetch(`${baseUrl}/api/games/past?${query}`);
      expect([query, list.status]).toEqual([query, 200]);
      const { games } = (await list.json()) as PastGamesResponse;
      expect([query, games.map((game) => game.gameId).sort()]).toEqual([
        query,
        [...expected].sort(),
      ]);
      const plot = await fetch(`${baseUrl}/api/games/past/activity?${query}`);
      expect([query, plot.status]).toEqual([query, 200]);
      const { total } = (await plot.json()) as PastGamesActivityResponse;
      expect([query, total]).toEqual([query, expected.length]);
    }
  });

  it("refuses a number that is not a rating, without a server error", async () => {
    for (const value of ["1e30", "99999999999999999999", "-1", "1.5", "x"]) {
      for (const field of ["minElo", "maxElo"]) {
        const url = `${baseUrl}/api/games/past?${field}=${value}`;
        expect([field, value, (await fetch(url)).status]).toEqual([
          field,
          value,
          400,
        ]);
      }
    }
  });
});

// ================================
// --- Activity plot ---
// ================================

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The window bounds, restated independently of the production helper: "today
 * and the 89 UTC days before it". The helper gets there by subtracting 90 days
 * from tomorrow's midnight, so agreeing here is evidence rather than an echo.
 */
const expectedWindow = () => {
  const now = new Date();
  const todayMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return {
    todayMidnight,
    oldestMidnight: todayMidnight - 89 * DAY_MS,
  };
};

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * A finished game dated to an arbitrary instant.
 *
 * The session is played out at the current time and the row is re-dated
 * afterwards, because the live clock aborts a game whose moves are stamped
 * three months ago - and `started_at` is the only thing the plot reads.
 */
async function seedGameStartedAt(
  config: PartialGameConfiguration,
  startedAtMs: number,
  seats?: { host: string; joiner: string },
): Promise<string> {
  // Seat names only survive for logged-in players: a guest seat is renamed
  // "Guest <Animal>" by the session, so a name filter needs real accounts.
  const gameId = await createCompletedGame({
    config,
    hostDisplayName: seats?.host,
    joinerDisplayName: seats?.joiner,
    hostAuthUserId: seats && `auth-${seats.host.toLowerCase()}`,
    joinerAuthUserId: seats && `auth-${seats.joiner.toLowerCase()}`,
  });
  await db
    .update(gamesTable)
    .set({ startedAt: new Date(startedAtMs) })
    .where(eq(gamesTable.gameId, gameId));
  return gameId;
}

const rapid6x6 = (
  variant: "standard" | "classic",
): PartialGameConfiguration => ({
  timeControl: { initialSeconds: 180, incrementSeconds: 2, preset: "rapid" },
  variant,
  rated: false,
  boardWidth: 6,
  boardHeight: 6,
});

describe("past games activity", () => {
  it("counts every matching game per UTC day, and only inside the window", async () => {
    const { todayMidnight, oldestMidnight } = expectedWindow();
    // Robust at any hour: never in the future, never before today's midnight.
    const todayInstant = Math.max(todayMidnight, Date.now() - 5_000);

    await seedGameStartedAt(rapid6x6("standard"), todayInstant);
    await seedGameStartedAt(rapid6x6("standard"), todayInstant);
    // One minute inside the oldest day the plot draws...
    await seedGameStartedAt(rapid6x6("standard"), oldestMidnight + 60_000);
    // ...and one minute before it, which must not be counted anywhere.
    await seedGameStartedAt(rapid6x6("standard"), oldestMidnight - 60_000);

    const res = await fetch(`${baseUrl}/api/games/past/activity`);
    expect(res.status).toBe(200);
    const activity = (await res.json()) as PastGamesActivityResponse;

    expect(activity.days.length).toBe(PAST_GAMES_ACTIVITY_DAYS);
    expect(activity.days[0]?.date).toBe(dayKey(oldestMidnight));
    expect(activity.days[activity.days.length - 1]?.date).toBe(
      dayKey(todayMidnight),
    );

    const byDate = new Map(activity.days.map((day) => [day.date, day.count]));
    expect(byDate.get(dayKey(todayMidnight))).toBe(2);
    expect(byDate.get(dayKey(oldestMidnight))).toBe(1);

    // The game a minute outside the window is excluded, not folded into the
    // first bucket: 3 of the 4 seeded games are in range.
    expect(activity.total).toBe(3);
    expect(activity.total).toBe(
      activity.days.reduce((sum, day) => sum + day.count, 0),
    );
  });

  it("applies the same filters as the listing, independently of paging", async () => {
    const { todayMidnight } = expectedWindow();
    const todayInstant = Math.max(todayMidnight, Date.now() - 5_000);

    await seedGameStartedAt(rapid6x6("classic"), todayInstant);
    await seedGameStartedAt(rapid6x6("classic"), todayInstant - DAY_MS);
    await seedGameStartedAt(rapid6x6("standard"), todayInstant);

    const activityRes = await fetch(
      `${baseUrl}/api/games/past/activity?variant=classic`,
    );
    expect(activityRes.status).toBe(200);
    const activity = (await activityRes.json()) as PastGamesActivityResponse;

    // The plot counts every matching game, not the page the reader is on.
    const listRes = await fetch(
      `${baseUrl}/api/games/past?variant=classic&page=1&pageSize=1`,
    );
    const list = (await listRes.json()) as PastGamesResponse;
    expect(list.games.length).toBe(1);
    expect(list.hasMore).toBe(true);

    expect(activity.total).toBe(2);

    // ...and the filter genuinely narrows: unfiltered sees the standard game too.
    const allRes = await fetch(`${baseUrl}/api/games/past/activity`);
    const all = (await allRes.json()) as PastGamesActivityResponse;
    expect(all.total).toBe(3);
  });

  it("buckets days in the reader's time zone, not Greenwich's", async () => {
    // 02:00 UTC is the previous evening on the US west coast, so this instant
    // belongs to different calendar days depending on who is looking.
    // The day is relative to now so it stays inside the activity window; only
    // the date moves, the UTC times of day (and so the shifts) stay fixed.
    const utcDayMs = expectedWindow().todayMidnight - 10 * DAY_MS;
    const utcDay = dayKey(utcDayMs);
    const instant = Date.parse(`${utcDay}T02:00:00Z`);
    await seedGameStartedAt(rapid6x6("standard"), instant);

    const read = async (timeZone: string) => {
      const res = await fetch(
        `${baseUrl}/api/games/past/activity?timeZone=${encodeURIComponent(timeZone)}`,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as PastGamesActivityResponse;
      return body.days.filter((day) => day.count > 0);
    };

    expect(await read("UTC")).toEqual([{ date: utcDay, count: 1 }]);
    // Same game, same row, one day earlier for a reader in Los Angeles.
    expect(await read("America/Los_Angeles")).toEqual([
      { date: dayKey(utcDayMs - DAY_MS), count: 1 },
    ]);
    // And a day later for one in Tokyo, from a late-morning UTC instant.
    const tokyoInstant = Date.parse(`${utcDay}T23:00:00Z`);
    await seedGameStartedAt(rapid6x6("standard"), tokyoInstant);
    const tokyo = await read("Asia/Tokyo");
    expect(tokyo).toContainEqual({
      date: dayKey(utcDayMs + DAY_MS),
      count: 1,
    });
  });

  it("rejects a time zone Postgres would not accept", async () => {
    const res = await fetch(
      `${baseUrl}/api/games/past/activity?timeZone=Mars%2FOlympus`,
    );
    expect(res.status).toBe(400);
  });

  it("normalizes player names identically for both projections", async () => {
    const { todayMidnight } = expectedWindow();
    const todayInstant = Math.max(todayMidnight, Date.now() - 5_000);

    for (const name of ["Ada", "Grace", "Linus", "Ken"]) {
      await seedUser({
        authUserId: `auth-${name.toLowerCase()}`,
        displayName: name.toLowerCase(),
        capitalizedDisplayName: name,
      });
    }

    await seedGameStartedAt(rapid6x6("standard"), todayInstant, {
      host: "Ada",
      joiner: "Grace",
    });
    await seedGameStartedAt(rapid6x6("standard"), todayInstant - DAY_MS, {
      host: "Grace",
      joiner: "Ada",
    });
    await seedGameStartedAt(rapid6x6("standard"), todayInstant, {
      host: "Linus",
      joiner: "Ken",
    });

    // Mixed case and surrounding whitespace: normalization now lives in the
    // shared condition builder rather than in the route, so the two
    // projections cannot disagree about which name was meant.
    const messy = encodeURIComponent("  aDa  ");

    const listRes = await fetch(
      `${baseUrl}/api/games/past?player1=${messy}&page=1&pageSize=50`,
    );
    const list = (await listRes.json()) as PastGamesResponse;
    expect(list.games.length).toBe(2);

    const activityRes = await fetch(
      `${baseUrl}/api/games/past/activity?player1=${messy}`,
    );
    const activity = (await activityRes.json()) as PastGamesActivityResponse;
    expect(activity.total).toBe(list.games.length);

    // The two games sit on different days, so this also pins the filtered
    // games to the right buckets rather than just to the right count.
    const byDate = new Map(activity.days.map((day) => [day.date, day.count]));
    expect(byDate.get(dayKey(todayMidnight))).toBe(1);
    expect(byDate.get(dayKey(todayMidnight - DAY_MS))).toBe(1);

    // Both filters at once still agrees across projections.
    const pairRes = await fetch(
      `${baseUrl}/api/games/past/activity?player1=${messy}&player2=GRACE`,
    );
    const pair = (await pairRes.json()) as PastGamesActivityResponse;
    expect(pair.total).toBe(2);

    const missRes = await fetch(
      `${baseUrl}/api/games/past/activity?player1=${messy}&player2=Linus`,
    );
    const miss = (await missRes.json()) as PastGamesActivityResponse;
    expect(miss.total).toBe(0);
  });

  it("excludes puzzle attempts and 1-move games, like the listing does", async () => {
    const { todayMidnight } = expectedWindow();
    const todayInstant = Math.max(todayMidnight, Date.now() - 5_000);

    await seedGameStartedAt(rapid6x6("standard"), todayInstant);

    // Straight to the table: the base exclusions are about rows the game flow
    // would not normally produce here.
    await db.insert(savedPuzzlesTable).values({
      id: "activity-puzzle-seed",
      displayName: "Activity Puzzle",
      sortIndex: 9999,
      config: {},
    });
    await db.insert(gamesTable).values({
      gameId: "activity-puzzle",
      variant: "standard",
      puzzleId: "activity-puzzle-seed",
      rated: false,
      timeControl: "rapid",
      boardWidth: 6,
      boardHeight: 6,
      movesCount: 12,
      startedAt: new Date(todayInstant),
      matchType: "friend",
    });
    await db.insert(gamesTable).values({
      gameId: "activity-one-move",
      variant: "standard",
      rated: false,
      timeControl: "rapid",
      boardWidth: 6,
      boardHeight: 6,
      movesCount: 1,
      startedAt: new Date(todayInstant),
      matchType: "friend",
    });

    const res = await fetch(`${baseUrl}/api/games/past/activity`);
    const activity = (await res.json()) as PastGamesActivityResponse;
    expect(activity.total).toBe(1);

    const listRes = await fetch(`${baseUrl}/api/games/past?page=1&pageSize=50`);
    const list = (await listRes.json()) as PastGamesResponse;
    expect(list.games.length).toBe(1);
  });
});
