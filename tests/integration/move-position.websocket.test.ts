/**
 * A move names the position that it was made for (a7a9b402). When a page loses its
 * connection it can send a move a second time, so a copy must never count: not
 * after the opponent's reply, and not after a takeback, where the number of moves
 * is the same again. A refused move is always answered, with the real state first.
 *
 * Uses Testcontainers for an ephemeral PostgreSQL, so this needs Docker.
 */

import { describe, it, beforeAll, afterAll, expect } from "bun:test";
import { WebSocket } from "ws";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import type {
  GameCreateResponse,
  JoinGameResponse,
} from "../../shared/contracts/games";
import type { ServerMessage } from "../../shared/contracts/websocket-messages";
import type { PartialGameConfiguration } from "../../server/games/store";
import { moveFromStandardNotation } from "../../shared/domain/standard-notation";

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve> | null = null;
let baseUrl: string;

const GAME_CONFIG: PartialGameConfiguration = {
  timeControl: { initialSeconds: 600, incrementSeconds: 0, preset: "rapid" },
  variant: "standard",
  randomStart: false,
  rated: false,
  boardWidth: 3,
  boardHeight: 3,
};

/** Message types that may arrive at any time. */
const BACKGROUND: ServerMessage["type"][] = ["welcome", "match-status"];

interface Seat {
  ws: WebSocket;
  /** The next message that is not background, or a timeout error. */
  next: () => Promise<ServerMessage>;
  send: (message: unknown) => void;
}

const openSeat = (gameId: string, socketToken: string): Promise<Seat> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${baseUrl.replace("http", "ws")}/ws/games/${gameId}?token=${socketToken}`,
      { headers: { Origin: "http://localhost:5173" } },
    );
    const buffer: ServerMessage[] = [];
    let waiting: ((message: ServerMessage) => void) | null = null;
    ws.on("message", (data: Buffer) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (BACKGROUND.includes(message.type)) return;
      if (waiting) {
        const deliver = waiting;
        waiting = null;
        deliver(message);
      } else {
        buffer.push(message);
      }
    });
    ws.on("error", reject);
    ws.on("open", () =>
      resolve({
        ws,
        send: (message) => ws.send(JSON.stringify(message)),
        next: () => {
          const queued = buffer.shift();
          if (queued) return Promise.resolve(queued);
          return new Promise((resolveNext, rejectNext) => {
            const timeout = setTimeout(
              () => rejectNext(new Error("Timed out waiting for a message")),
              5_000,
            );
            waiting = (message) => {
              clearTimeout(timeout);
              resolveNext(message);
            };
          });
        },
      }),
    );
  });

/** The seat's next message, which must be of the given type. */
async function expectNext<T extends ServerMessage["type"]>(
  seat: Seat,
  type: T,
): Promise<Extract<ServerMessage, { type: T }>> {
  const message = await seat.next();
  expect(message.type).toBe(type);
  return message as Extract<ServerMessage, { type: T }>;
}

/** Proves the server sent this seat nothing since its last read. */
async function expectNothingSent(seat: Seat): Promise<void> {
  seat.send({ type: "ping" });
  await expectNext(seat, "pong");
}

/**
 * A started guest game on the 3x3 board. The host is Player 1 and moves
 * first; both sockets are open, and the opening state has been read.
 */
async function startGame() {
  const created = await fetch(`${baseUrl}/api/games`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      config: GAME_CONFIG,
      matchType: "friend",
      hostDisplayName: "Guest",
      hostIsPlayer1: true,
    }),
  });
  expect(created.status).toBe(201);
  const game = (await created.json()) as GameCreateResponse;

  const joined = await fetch(`${baseUrl}/api/games/${game.gameId}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ displayName: "Guest" }),
  });
  expect(joined.status).toBe(200);
  const join = (await joined.json()) as JoinGameResponse;
  if (join.role !== "player") throw new Error("The joiner got no seat");

  const p1 = await openSeat(game.gameId, game.socketToken);
  const p2 = await openSeat(game.gameId, join.socketToken);
  await expectNext(p1, "state");
  await expectNext(p2, "state");
  return { game, p1, p2 };
}

const submit = (notation: string, positionId?: number) => ({
  type: "submit-move",
  move: moveFromStandardNotation(notation, GAME_CONFIG.boardHeight),
  ...(positionId === undefined ? {} : { positionId }),
});

/** Both seats read the state after a move that counts. */
async function played(p1: Seat, p2: Seat) {
  const { state } = await expectNext(p1, "state");
  await expectNext(p2, "state");
  return state;
}

/** The seat hears the state, and then that its move was refused. */
async function refused(seat: Seat) {
  const { state } = await expectNext(seat, "state");
  const { positionId, reason } = await expectNext(seat, "move-refused");
  return { state, positionId, reason };
}

describe("a move for a position", () => {
  beforeAll(async () => {
    const handle = await setupEphemeralDb();
    container = handle.container;
    const { createApp } = await import("../../server/app");
    const { app, websocket } = createApp();
    server = Bun.serve({ fetch: app.fetch, websocket, port: 0 });
    baseUrl = `http://localhost:${server.port}`;
  }, 120_000);

  afterAll(async () => {
    if (server) await server.stop(true);
    await teardownEphemeralDb(container);
  }, 60_000);

  it("counts once, also when a copy comes after the opponent's reply", async () => {
    const { p1, p2 } = await startGame();
    p1.send(submit("Cb2", 0));
    expect((await played(p1, p2)).positionId).toBe(1);

    p1.send(submit("Cb2", 0));
    expect((await refused(p1)).state.moveCount).toBe(1);

    p2.send(submit("Cb2", 1));
    expect((await played(p1, p2)).positionId).toBe(2);
    // Player 1's turn again, and the old move would be legal.
    p1.send(submit("Ca3", 0));
    const answer = await refused(p1);
    expect(answer).toMatchObject({ positionId: 0, reason: null });
    expect(answer.state.moveCount).toBe(2);
    await expectNothingSent(p2);
  });

  it("does not count after a takeback, when the number of moves is the same", async () => {
    const { p1, p2 } = await startGame();
    p1.send(submit("Cb2", 0));
    await played(p1, p2);
    p1.send({ type: "takeback-offer" });
    await expectNext(p2, "takeback-offer");
    p2.send({ type: "takeback-accept" });
    const back = await played(p1, p2);
    expect(back).toMatchObject({ moveCount: 0, positionId: 2 });

    p1.send(submit("Cb2", 0));
    expect((await refused(p1)).state.moveCount).toBe(0);
    p1.send(submit("Cb2", 2));
    expect((await played(p1, p2)).moveCount).toBe(1);
  });

  it("says why an illegal move was refused, and takes the next one", async () => {
    const { p1, p2 } = await startGame();
    p1.send(submit("Cc1", 0));
    const { state, reason } = await refused(p1);
    expect(state.moveCount).toBe(0);
    expect(reason).toBeString();
    p1.send(submit("Cb2", 0));
    expect((await played(p1, p2)).moveCount).toBe(1);
  });

  it("is not refused after a gift of time", async () => {
    const { p1, p2 } = await startGame();
    p2.send({
      type: "action-request",
      requestId: "gift",
      action: "giveTime",
      payload: { seconds: 60 },
    });
    expect((await expectNext(p1, "state")).state.positionId).toBe(0);
    p1.send(submit("Cb2", 0));
    expect((await expectNext(p1, "state")).state.moveCount).toBe(1);
  });

  it("shows a winning move to its second copy while the game is still being stored", async () => {
    const { game, p1, p2 } = await startGame();
    p1.send(submit("Cb3.Cb2", 0));
    await played(p1, p2);
    p2.send(submit(">a1", 1));
    await played(p1, p2);

    const { db } = await import("../../server/db");
    const { sql } = await import("drizzle-orm");
    const stored = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<void>();
    const lock = db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE games IN ACCESS EXCLUSIVE MODE`);
      locked.resolve();
      await stored.promise;
    });
    await locked.promise;
    try {
      p1.send(submit("Cc2.Cc1", 2));
      // The page comes back on a new connection and cannot know that it won.
      const again = await openSeat(game.gameId, game.socketToken);
      const { state } = await expectNext(again, "state");
      expect(state.status).toBe("finished");
      again.send(submit("Cc2.Cc1", 2));
      const copy = await refused(again);
      expect(copy.state.history[2].notation).toBe(state.history[2].notation);
      expect(copy.state.result?.winner).toBe(1);
      again.ws.close();
    } finally {
      stored.resolve();
      await lock;
    }
    expect((await expectNext(p2, "state")).state.status).toBe("finished");
  });

  it("counts without a position too, for a page from before", async () => {
    const { p1, p2 } = await startGame();
    p1.send(submit("Cb2"));
    expect((await played(p1, p2)).moveCount).toBe(1);
    p1.send(submit("Cb2"));
    await expectNext(p1, "error");
  });
});
