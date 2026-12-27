/**
 * A game that ends while the database is away (task 569eb9f2): everybody at the
 * board hears the end, each failed write is one log line without a player's
 * value, and the clean-up saves the game later, once.
 *
 * One case for each way a game ends. The server reaches the database through a
 * relay, which can refuse every connection, or take one and never answer.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  spyOn,
} from "bun:test";
import net from "node:net";
import { WebSocket } from "ws";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import type {
  GameCreateResponse,
  JoinGameResponse,
} from "../../shared/contracts/games";
import type { ServerMessage } from "../../shared/contracts/websocket-messages";
import type {
  CustomBotClientMessage,
  CustomBotServerMessage,
} from "../../shared/contracts/custom-bot-protocol";
import { buildStandardInitialState } from "../../shared/domain/standard-setup";
import { moveFromStandardNotation } from "../../shared/domain/standard-notation";
import { SAVE_WAIT_MS } from "../../server/games/finish-sequence";
import { applyRatedGame } from "../../server/games/rated-game";
import { initialRating, Outcome } from "../../server/games/rating-system";

const BOARD = 3;
const LOG_METHODS = ["log", "info", "warn", "error", "debug"] as const;
const BOT_GRACE_MS = 300;

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve>;
/** The test's own connection, not through the relay. */
let sql: ReturnType<typeof import("postgres")>;
let relay: Relay;

let store: typeof import("../../server/games/store");
let gameSocket: typeof import("../../server/routes/game-socket");
let sweepEndedSessions: typeof import("../../server/games/session-maintenance").sweepEndedSessions;
let ensureUserExists: typeof import("../../server/db/user-helpers").ensureUserExists;

let log: string[] = [];
let spies: { mockRestore: () => void }[] = [];
let sockets: WebSocket[] = [];

interface Relay {
  port: number;
  /** No connection is accepted, and the open ones are cut. */
  refuse: () => Promise<void>;
  /** The connections stay open, and nothing comes back. */
  fallSilent: () => void;
  /** The database commits once more, and the connection is cut before the
   * server hears of it. */
  loseNextCommit: () => void;
  restore: () => Promise<void>;
}

const startRelay = async (host: string, target: number): Promise<Relay> => {
  const open = new Set<net.Socket>();
  let silent = false;
  let losesCommit = false;
  const cut = (): void => {
    for (const socket of open) socket.destroy();
    open.clear();
  };
  const listener = net.createServer((client) => {
    open.add(client);
    client.on("error", () => client.destroy());
    client.on("close", () => open.delete(client));
    const upstream = net.connect(target, host);
    open.add(upstream);
    upstream.on("error", () => client.destroy());
    upstream.on("close", () => {
      open.delete(upstream);
      client.destroy();
    });
    client.on("close", () => upstream.destroy());
    client.on("data", (data: Buffer) => {
      if (silent) return;
      upstream.write(data);
    });
    upstream.on("data", (data: Buffer) => {
      if (losesCommit && data.includes("COMMIT")) {
        losesCommit = false;
        client.destroy();
        return;
      }
      client.write(data);
    });
  });
  const listen = (port: number): Promise<void> =>
    new Promise((resolve) => listener.listen(port, "127.0.0.1", resolve));
  await listen(0);
  const { port } = listener.address() as net.AddressInfo;
  return {
    port,
    refuse: async () => {
      const closed = new Promise((resolve) => listener.close(resolve));
      cut();
      await closed;
    },
    fallSilent: () => {
      silent = true;
    },
    loseNextCommit: () => {
      losesCommit = true;
    },
    restore: async () => {
      losesCommit = false;
      if (silent) {
        silent = false;
        cut();
      }
      if (!listener.listening) await listen(port);
    },
  };
};

beforeAll(async () => {
  // Read when the server's modules load.
  process.env.BOT_DISCONNECT_GRACE_MS = String(BOT_GRACE_MS);
  const handle = await setupEphemeralDb();
  container = handle.container;
  const postgres = (await import("postgres")).default;
  sql = postgres(handle.connectionUrl);
  const url = new URL(handle.connectionUrl);
  relay = await startRelay(url.hostname, Number(url.port));
  url.hostname = "127.0.0.1";
  url.port = String(relay.port);
  // A connection that was cut with a query waiting to go out never sends
  // anything again (a fault of postgres.js 3): each use of it ends at this
  // limit, which is 30 s without a word from us.
  url.searchParams.set("connect_timeout", "1");
  process.env.DATABASE_URL = url.toString();

  const { createApp } = await import("../../server/app");
  store = await import("../../server/games/store");
  gameSocket = await import("../../server/routes/game-socket");
  ({ sweepEndedSessions } =
    await import("../../server/games/session-maintenance"));
  ({ ensureUserExists } = await import("../../server/db/user-helpers"));
  const { app, websocket } = createApp();
  server = Bun.serve({ fetch: app.fetch, websocket, port: 0 });
}, 120_000);

afterAll(async () => {
  if (server) await Promise.race([server.stop(true), Bun.sleep(5_000)]);
  await sql?.end();
  await teardownEphemeralDb(container);
}, 60_000);

beforeEach(() => {
  log = [];
  spies = LOG_METHODS.map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      log.push(
        args
          .map((arg) =>
            typeof arg === "string" ? arg : Bun.inspect(arg, { depth: 8 }),
          )
          .join(" "),
      );
    }),
  );
});

afterEach(async () => {
  for (const socket of sockets) socket.close();
  sockets = [];
  for (const spy of spies) spy.mockRestore();
  await relay.restore();
});

const until = async (
  what: string,
  done: () => boolean | Promise<boolean>,
): Promise<void> => {
  const end = Date.now() + 15_000;
  while (!(await done())) {
    if (Date.now() > end) {
      throw new Error(`timeout: ${what}\n${log.slice(-15).join("\n")}`);
    }
    await Bun.sleep(10);
  }
};

/**
 * For the preparation of a case only: the case before can leave dead
 * connections in the server's pool (see connect_timeout above).
 */
const withRetries = async <T>(ask: () => Promise<T>): Promise<T> => {
  for (let left = 10; ; left--) {
    try {
      return await ask();
    } catch (error) {
      if (left === 0) throw error;
    }
  }
};

const postOnce = async <T>(
  path: string,
  user: string,
  body: Record<string, unknown>,
): Promise<T> => {
  const response = await fetch(`http://localhost:${server.port}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-user-id": user },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${String(response.status)} ${await response.text()}`);
  }
  return (await response.json()) as T;
};
const post = <T>(...args: Parameters<typeof postOnce>): Promise<T> =>
  withRetries(() => postOnce<T>(...args));

const openSocket = async (path: string, user?: string): Promise<WebSocket> => {
  const socket = new WebSocket(`ws://localhost:${server.port}${path}`, {
    headers: {
      Origin: "http://localhost:5173",
      ...(user ? { "x-test-user-id": user } : {}),
    },
  });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.on("open", resolve);
    socket.on("error", reject);
  });
  return socket;
};

interface Seat {
  heard: ServerMessage[];
  send: (message: Record<string, unknown>) => void;
  move: (notation: string) => void;
}

const sit = async (
  gameId: string,
  user: string,
  token: string,
): Promise<Seat> => {
  const socket = await openSocket(`/ws/games/${gameId}?token=${token}`, user);
  const heard: ServerMessage[] = [];
  socket.on("message", (data: Buffer) =>
    heard.push(JSON.parse(data.toString()) as ServerMessage),
  );
  const send = (message: Record<string, unknown>): void =>
    socket.send(JSON.stringify(message));
  return {
    heard,
    send,
    move: (notation) =>
      send({
        type: "submit-move",
        move:
          notation === "---"
            ? { actions: [] }
            : moveFromStandardNotation(notation, BOARD),
      }),
  };
};

const config = (rated: boolean, initialSeconds: number) => ({
  timeControl: { initialSeconds, incrementSeconds: 0, preset: "rapid" },
  variant: "standard",
  randomStart: false,
  rated,
  boardWidth: BOARD,
  boardHeight: BOARD,
});

const movesPlayed = (gameId: string, count: number): Promise<void> =>
  until(
    `move ${String(count)}`,
    () => store.getSession(gameId).gameState.moveCount === count,
  );

let accounts = 0;

/** A rated game of two new accounts, after each player's first move. */
const ratedGame = async (initialSeconds = 600) => {
  accounts += 1;
  const users = [`end-one-${accounts}`, `end-two-${accounts}`];
  for (const id of users) await withRetries(() => ensureUserExists({ id }));
  const created = await post<GameCreateResponse>("/api/games", users[0], {
    config: config(true, initialSeconds),
    matchType: "friend",
    hostDisplayName: "One",
    hostIsPlayer1: true,
  });
  const { gameId } = created;
  const joined = await post<JoinGameResponse>(
    `/api/games/${gameId}/join`,
    users[1],
    { displayName: "Two" },
  );
  if (joined.role !== "player") throw new Error("expected a seat");
  const seats = [
    await sit(gameId, users[0], created.socketToken),
    await sit(gameId, users[1], joined.socketToken),
  ];
  seats[0].move("Cb3.Cb2");
  await movesPlayed(gameId, 1);
  seats[1].move(">a1");
  await movesPlayed(gameId, 2);
  return { gameId, users, seats };
};

/** Every seat has the final board and then the final status. */
const allHearTheEnd = async (seats: Seat[]): Promise<void> => {
  await until("the end at each board", () =>
    seats.every(({ heard }) => {
      const end = heard.findIndex(
        (m) => m.type === "state" && m.state.status === "finished",
      );
      return (
        end !== -1 && heard.slice(end).some((m) => m.type === "match-status")
      );
    }),
  );
  for (const { heard } of seats) {
    expect(heard.filter((m) => m.type === "error")).toEqual([]);
  }
};

/** Of this game: a late write of the case before can fail during this one. */
const failures = (gameId: string): string[] =>
  log.filter(
    (line) =>
      /^\[(ratings|persistence)\] failed/.test(line) && line.includes(gameId),
  );

/** One real clean-up, after the time that an ended game stays in memory. */
const sweep = async (gameId: string): Promise<void> => {
  for (const socket of sockets) socket.close();
  await until("the seats to be empty", () => {
    const { host, joiner } = store.getSession(gameId).players;
    return (
      !gameSocket.hasGameConnections(gameId) &&
      !host.connected &&
      (!joiner.connected || joiner.configType === "bot")
    );
  });
  await sweepEndedSessions(
    Date.now() + store.ENDED_SESSION_RETENTION_MS + 1_000,
    gameSocket.hasGameConnections,
    gameSocket.endGameEngineSessions,
  );
};

const inMemory = (gameId: string): boolean => {
  try {
    store.getSession(gameId);
    return true;
  } catch {
    return false;
  }
};

/** The clean-up runs every minute, until the game is saved and released. */
const sweepUntilReleased = (gameId: string): Promise<void> =>
  until("the clean-up to save the game", async () => {
    await sweep(gameId);
    return !inMemory(gameId);
  });

const storedGames = async (gameId: string): Promise<number> =>
  (await sql`SELECT 1 FROM games WHERE game_id = ${gameId}`).length;

/** Both chains of both players, as one game of two new players leaves them. */
const expectRatedOnce = async (
  gameId: string,
  users: string[],
  outcomeForOne: Outcome,
): Promise<void> => {
  const events = await sql`
    SELECT 1 FROM rating_events WHERE game_id = ${gameId}`;
  expect(events).toHaveLength(1);
  const once = applyRatedGame(
    { a: initialRating(), b: initialRating() },
    outcomeForOne,
  );
  for (const [index, side] of [
    { rating: once.a.rating, record: once.recordA },
    { rating: once.b.rating, record: once.recordB },
  ].entries()) {
    for (const table of ["ratings", "global_ratings"]) {
      const rows = await sql<
        { rating: number; wins: number; losses: number }[]
      >`
        SELECT r.rating, r.record_wins AS wins, r.record_losses AS losses
        FROM ${sql(table)} r JOIN user_auth a USING (user_id)
        WHERE a.auth_user_id = ${users[index]}`;
      expect(rows).toHaveLength(1);
      expect(Number(rows[0].rating)).toBeCloseTo(side.rating, 2);
      expect(rows[0].wins).toBe(side.record.wins);
      expect(rows[0].losses).toBe(side.record.losses);
    }
  }
};

describe("a rated game that ends while the database is away", () => {
  const ends: {
    name: string;
    after: string;
    outcomeForOne: Outcome;
    initialSeconds?: number;
    end: (seats: Seat[]) => void | Promise<void>;
  }[] = [
    {
      name: "a winning move",
      after: "move",
      outcomeForOne: Outcome.Win,
      end: ([one]) => one.move("Cc2.Cc1"),
    },
    {
      name: "a resignation",
      after: "resign",
      outcomeForOne: Outcome.Win,
      end: ([, two]) => two.send({ type: "resign" }),
    },
    {
      name: "a resignation as an action request",
      after: "resign",
      outcomeForOne: Outcome.Loss,
      end: ([one]) =>
        one.send({
          type: "action-request",
          requestId: crypto.randomUUID(),
          action: "resign",
        }),
    },
    {
      name: "an accepted draw",
      after: "draw",
      outcomeForOne: Outcome.Tie,
      end: async ([one, two]) => {
        one.send({ type: "draw-offer" });
        await until("the offer", () =>
          two.heard.some((m) => m.type === "draw-offer"),
        );
        two.send({ type: "draw-accept" });
      },
    },
    {
      name: "a clock at zero",
      after: "timeout",
      // The second player has moved, so the first one's clock runs out.
      outcomeForOne: Outcome.Loss,
      initialSeconds: 4,
      end: () => undefined,
    },
  ];

  for (const { name, after, outcomeForOne, initialSeconds, end } of ends) {
    it(`${name}: both hear it, and it counts once, later`, async () => {
      const { gameId, users, seats } = await ratedGame(initialSeconds);
      await relay.refuse();
      expect(store.getSession(gameId).gameState.status).toBe("playing");
      await end(seats);
      await allHearTheEnd(seats);

      expect(failures(gameId).map((line) => line.split(" {")[0])).toEqual([
        `[ratings] failed after ${after}`,
        `[persistence] failed after ${after}`,
      ]);
      for (const user of users) {
        expect(failures(gameId).join("\n")).not.toContain(user);
      }

      // Still away: the game stays in memory.
      await sweep(gameId);
      expect(store.getSession(gameId).gameState.status).toBe("finished");

      await relay.restore();
      await sweepUntilReleased(gameId);
      expect(await storedGames(gameId)).toBe(1);
      await expectRatedOnce(gameId, users, outcomeForOne);
    }, 60_000);
  }

  it("a database that gives no answer holds up the end for a moment only", async () => {
    const { gameId, users, seats } = await ratedGame();
    relay.fallSilent();
    seats[1].send({ type: "resign" });
    await allHearTheEnd(seats);
    const late = log.filter((line) => line.includes("no answer yet"));
    expect(late).toHaveLength(1);
    expect(late[0]).toStartWith("[ratings] no answer yet after resign");

    // The late write and the clean-up now both try to save the game.
    await relay.restore();
    await sweepUntilReleased(gameId);
    expect(await storedGames(gameId)).toBe(1);
    await expectRatedOnce(gameId, users, Outcome.Win);
  }, 60_000);

  it("a rating that is saved, with its answer lost, does not count again", async () => {
    const { gameId, users, seats } = await ratedGame();
    relay.loseNextCommit();
    seats[1].send({ type: "resign" });
    await allHearTheEnd(seats);
    expect(failures(gameId)[0]).toStartWith("[ratings] failed after resign");
    await sweepUntilReleased(gameId);
    expect(await storedGames(gameId)).toBe(1);
    await expectRatedOnce(gameId, users, Outcome.Win);
  }, 60_000);

  for (const { table, failed } of [
    { table: "game_players", failed: "[persistence]" },
    { table: "rating_events", failed: "[ratings]" },
    // The last writes of the rating: the ones before it must not stay.
    { table: "global_ratings", failed: "[ratings]" },
  ]) {
    it(`only ${failed} fails, at ${table}: the later try does not repeat the other`, async () => {
      const { gameId, users, seats } = await ratedGame();
      await sql.unsafe(`ALTER TABLE ${table} RENAME TO is_away`);
      try {
        seats[1].send({ type: "resign" });
        await allHearTheEnd(seats);
      } finally {
        await sql.unsafe(`ALTER TABLE is_away RENAME TO ${table}`);
      }
      expect(failures(gameId).map((line) => line.split(" {")[0])).toEqual([
        `${failed} failed after resign`,
      ]);

      await sweepUntilReleased(gameId);
      expect(await storedGames(gameId)).toBe(1);
      await expectRatedOnce(gameId, users, Outcome.Win);
    }, 60_000);
  }
});

/** A bot that plays `moves` by ply, and refuses the move that makes `refuses`. */
const attachBot = async (
  clientId: string,
  moves: Record<number, string>,
  refuses?: number,
): Promise<WebSocket> => {
  const socket = await openSocket("/ws/custom-bot");
  const send = (message: CustomBotClientMessage): void =>
    socket.send(JSON.stringify(message));
  let attached = false;
  socket.on("message", (data: Buffer) => {
    const asked = JSON.parse(data.toString()) as CustomBotServerMessage;
    const ok = { success: true, error: "" };
    if (asked.type === "attached") {
      attached = true;
    } else if (asked.type === "start_game_session") {
      send({ type: "game_session_started", bgsId: asked.bgsId, ...ok });
    } else if (asked.type === "end_game_session") {
      send({ type: "game_session_ended", bgsId: asked.bgsId, ...ok });
    } else if (asked.type === "apply_move") {
      const ply = asked.expectedPly + 1;
      send({
        type: "move_applied",
        bgsId: asked.bgsId,
        ply,
        ...(ply === refuses ? { success: false, error: "no" } : ok),
      });
    } else if (asked.type === "evaluate_position") {
      send({
        type: "evaluate_response",
        bgsId: asked.bgsId,
        ply: asked.expectedPly,
        bestMove: moves[asked.expectedPly] ?? "---",
        evaluation: 0,
        ...ok,
      });
    }
  });
  send({
    type: "attach",
    protocolVersion: 3,
    clientId,
    bots: [
      {
        botId: "b",
        name: `Bot ${clientId}`,
        username: null,
        variants: {
          standard: {
            boardWidth: { min: 3, max: 15 },
            boardHeight: { min: 3, max: 15 },
            recommended: [{ boardWidth: BOARD, boardHeight: BOARD }],
          },
        },
      },
    ],
    client: { name: "game-end-bot", version: "3.0.0" },
  });
  await until("the attach", () => attached);
  return socket;
};

/** A game against the bot, after the first move of each side. */
const botGame = async (clientId: string, user: string) => {
  const { gameId, socketToken } = await post<{
    gameId: string;
    socketToken: string;
  }>("/api/bots/play", user, {
    botId: `${clientId}:b`,
    config: {
      ...config(false, 600),
      variantConfig: buildStandardInitialState(BOARD, BOARD),
    },
    hostDisplayName: "Player",
    hostIsPlayer1: true,
  });
  const player = await sit(gameId, user, socketToken);
  player.move("---");
  // The bot's answer is on the player's board.
  await until("the bot's first move", () =>
    player.heard.some((m) => m.type === "state" && m.state.moveCount === 2),
  );
  return { gameId, player };
};

// A game against a bot is never rated, so only the save of the game can fail.
describe("a bot game that ends while the database is away", () => {
  const ends: {
    name: string;
    clientId: string;
    after: string;
    refuses?: number;
    end: (player: Seat, bot: WebSocket) => void;
  }[] = [
    {
      name: "the bot's winning move",
      clientId: "end-wins",
      after: "bot move",
      end: (player) => player.move("---"),
    },
    {
      name: "a bot whose engine fails",
      clientId: "end-fails",
      after: "bot resignation",
      refuses: 3,
      end: (player) => player.move("---"),
    },
    {
      name: "a bot that does not come back",
      clientId: "end-leaves",
      after: "bot disconnect",
      end: (_player, bot) => bot.close(),
    },
  ];

  for (const { name, clientId, after, refuses, end } of ends) {
    it(`${name}: the player hears it, and it is stored once, later`, async () => {
      const bot = await attachBot(
        clientId,
        { 1: "Cb3.Cb2", 3: "Ca2.Ca1" },
        refuses,
      );
      const user = `user-${clientId}`;
      const { gameId, player } = await botGame(clientId, user);

      await relay.refuse();
      end(player, bot);
      await allHearTheEnd([player]);
      expect(failures(gameId).map((line) => line.split(" {")[0])).toEqual([
        `[persistence] failed after ${after}`,
      ]);
      expect(failures(gameId)[0]).not.toContain(user);

      await relay.restore();
      await sweepUntilReleased(gameId);
      expect(await storedGames(gameId)).toBe(1);
    }, 60_000);
  }

  it("two games of a bot that is gone, and no answer from the database: nobody waits for the other game", async () => {
    const bot = await attachBot("end-two", { 1: "Cb3.Cb2" });
    const games = [
      await botGame("end-two", "user-end-two-a"),
      await botGame("end-two", "user-end-two-b"),
    ];
    relay.fallSilent();
    bot.close();
    const from = Date.now();
    await allHearTheEnd(games.map(({ player }) => player));
    expect(Date.now() - from).toBeLessThan(BOT_GRACE_MS + 1.7 * SAVE_WAIT_MS);
  }, 60_000);
});
