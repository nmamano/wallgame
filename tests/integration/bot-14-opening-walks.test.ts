/**
 * The bot's opening move waits for the opening walks (Nil, 2026-12-25: "the
 * path highlight at the beginning from the cat to the mouse gets cut off by
 * the bot's move almost instantly"). The engine still searches at once; the
 * server holds only the move.
 *
 * The cases run side by side: each one waits HOLD_MS or more for real.
 */

import { describe, it, beforeAll, afterAll, expect } from "bun:test";
import { WebSocket } from "ws";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import type { ServerMessage } from "../../shared/contracts/websocket-messages";
import type { GameConfiguration } from "../../shared/domain/game-types";
import { GameState } from "../../shared/domain/game-state";
import { buildStandardInitialState } from "../../shared/domain/standard-setup";
import { openingMoveHoldSeconds } from "../../shared/domain/walks";
import type {
  CustomBotServerMessage,
  CustomBotClientMessage,
} from "../../shared/contracts/custom-bot-protocol";

const gameConfig: GameConfiguration = {
  timeControl: { initialSeconds: 600, incrementSeconds: 0, preset: "rapid" },
  variant: "standard",
  randomStart: false,
  rated: false,
  boardWidth: 3,
  boardHeight: 3,
  variantConfig: buildStandardInitialState(3, 3),
};
const HOLD_MS = openingMoveHoldSeconds(new GameState(gameConfig, 0)) * 1000;
/** A timer can fire a moment early. */
const TIMER_SLACK_MS = 5;

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let getSession: typeof import("../../server/games/store").getSession;
let getLatestHistoryEntry: typeof import("../../server/games/bgs-store").getLatestHistoryEntry;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const until = async (
  what: string,
  condition: () => boolean,
  timeoutMs = 10_000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timeout waiting for ${what}`);
    await sleep(5);
  }
};

const openSocket = async (path: string, userId?: string) => {
  const ws = new WebSocket(baseUrl.replace("http", "ws") + path, {
    headers: {
      Origin: "http://localhost:5173",
      ...(userId ? { "x-test-user-id": userId } : {}),
    },
  });
  await new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
  });
  return ws;
};

/** A bot that answers every request, its first evaluation after a delay. */
const attachBot = async (clientId: string, searchMs = 0) => {
  const ws = await openSocket("/ws/custom-bot");
  const asked: CustomBotServerMessage[] = [];
  const send = (msg: CustomBotClientMessage) => ws.send(JSON.stringify(msg));
  ws.on("message", (data: Buffer) => {
    const msg = JSON.parse(data.toString()) as CustomBotServerMessage;
    asked.push(msg);
    const ok = { success: true, error: "" };
    if (msg.type === "start_game_session") {
      send({ type: "game_session_started", bgsId: msg.bgsId, ...ok });
    } else if (msg.type === "end_game_session") {
      send({ type: "game_session_ended", bgsId: msg.bgsId, ...ok });
    } else if (msg.type === "apply_move") {
      send({
        type: "move_applied",
        bgsId: msg.bgsId,
        ply: msg.expectedPly + 1,
        ...ok,
      });
    } else if (msg.type === "evaluate_position") {
      const { bgsId, expectedPly: ply } = msg;
      setTimeout(
        () =>
          send({
            type: "evaluate_response",
            bgsId,
            ply,
            bestMove: "---",
            evaluation: 0,
            ...ok,
          }),
        ply === 0 ? searchMs : 0,
      );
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
            recommended: [{ boardWidth: 3, boardHeight: 3 }],
          },
        },
      },
    ],
    client: { name: "opening-walks-bot", version: "3.0.0" },
  });
  await until("the attach", () => asked.some((m) => m.type === "attached"));
  const count = (type: CustomBotServerMessage["type"]) =>
    asked.filter((m) => m.type === type).length;
  return { ws, count };
};

/** The player's connection: what each state message showed, and when. */
const connect = async (userId: string, gameId: string, socketToken: string) => {
  const startedAt = Date.now();
  const ws = await openSocket(
    `/ws/games/${gameId}?token=${socketToken}`,
    userId,
  );
  const messages: ServerMessage[] = [];
  /** The plies on the board after each state message. */
  const plies: { ply: number; at: number }[] = [];
  ws.on("message", (data: Buffer) => {
    const msg = JSON.parse(data.toString()) as ServerMessage;
    messages.push(msg);
    if (msg.type === "state") {
      plies.push({ ply: msg.state.history.length, at: Date.now() });
    }
  });
  return {
    ws,
    startedAt,
    messages,
    plies,
    send: (msg: object) => ws.send(JSON.stringify(msg)),
    /** When the board first showed `ply` moves, counted from `since`. */
    msUntilPly: async (ply: number, since = startedAt) => {
      const seen = () => plies.find((p) => p.ply === ply && p.at >= since);
      await until(`ply ${ply}`, () => seen() !== undefined);
      return seen()!.at - since;
    },
  };
};

const createGame = async (clientId: string, botOpens: boolean) => {
  const res = await fetch(`${baseUrl}/api/bots/play`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-test-user-id": `user-${clientId}`,
    },
    body: JSON.stringify({
      botId: `${clientId}:b`,
      config: gameConfig,
      hostDisplayName: "Player",
      hostIsPlayer1: !botOpens,
    }),
  });
  if (res.status !== 201) throw new Error(await res.text());
  return (await res.json()) as {
    gameId: string;
    token: string;
    socketToken: string;
  };
};

/** A game that the bot opens, with the player connected. */
const startBotOpens = async (clientId: string, searchMs = 0) => {
  const bot = await attachBot(clientId, searchMs);
  const game = await createGame(clientId, true);
  const player = await connect(
    `user-${clientId}`,
    game.gameId,
    game.socketToken,
  );
  return {
    bot,
    game,
    player,
    session: () => getSession(game.gameId),
    /** The engine has answered: only the walks hold the move now. */
    answered: () =>
      until("the engine's answer", () => !!getLatestHistoryEntry(game.gameId)),
  };
};

describe.concurrent("the bot's opening move waits for the walks", () => {
  beforeAll(async () => {
    container = (await setupEphemeralDb()).container;
    const { createApp } = await import("../../server/app");
    getSession = (await import("../../server/games/store")).getSession;
    getLatestHistoryEntry = (await import("../../server/games/bgs-store"))
      .getLatestHistoryEntry;
    const { app, websocket } = createApp();
    server = Bun.serve({ fetch: app.fetch, websocket, port: 0 });
    baseUrl = `http://localhost:${server.port}`;
  }, 120_000);

  afterAll(async () => {
    await Promise.race([server.stop(true), sleep(5000)]);
    await teardownEphemeralDb(container);
  }, 60_000);

  it("searches at once and moves when the walks are over", async () => {
    const { bot, player } = await startBotOpens("ow-hold");
    await until("the search", () => bot.count("evaluate_position") === 1);
    expect(Date.now() - player.startedAt).toBeLessThan(HOLD_MS / 2);

    expect(await player.msUntilPly(1)).toBeGreaterThanOrEqual(
      HOLD_MS - TIMER_SLACK_MS,
    );
    expect(bot.count("apply_move")).toBe(1);
  }, 30_000);

  it("moves as soon as a search longer than the walks ends", async () => {
    const searchMs = HOLD_MS * 1.3;
    const { bot, player } = await startBotOpens("ow-slow", searchMs);
    const ms = await player.msUntilPly(1);
    expect(ms).toBeGreaterThanOrEqual(searchMs - TIMER_SLACK_MS);
    expect(ms).toBeLessThan(searchMs + HOLD_MS / 2);
    expect(bot.count("apply_move")).toBe(1);
  }, 30_000);

  it("waits for nothing when the human opens", async () => {
    await attachBot("ow-human");
    const { gameId, socketToken } = await createGame("ow-human", false);
    const player = await connect("user-ow-human", gameId, socketToken);
    player.send({ type: "submit-move", move: { actions: [] } });
    expect(await player.msUntilPly(2)).toBeLessThan(HOLD_MS / 2);
  }, 30_000);

  it("does not start the wait again when the player reconnects", async () => {
    const { bot, game, player } = await startBotOpens("ow-reconnect");
    await sleep(HOLD_MS * 0.8);
    player.ws.close();
    const again = await connect(
      "user-ow-reconnect",
      game.gameId,
      game.socketToken,
    );
    const ms = await again.msUntilPly(1, player.startedAt);
    expect(ms).toBeGreaterThanOrEqual(HOLD_MS - TIMER_SLACK_MS);
    expect(ms).toBeLessThan(HOLD_MS * 1.7);
    await sleep(HOLD_MS);
    expect(bot.count("apply_move")).toBe(1);
  }, 30_000);

  it("a rematch waits from the player's connect, not from the engine's answer", async () => {
    const bot = await attachBot("ow-rematch");
    const first = await createGame("ow-rematch", false);
    const player = await connect(
      "user-ow-rematch",
      first.gameId,
      first.socketToken,
    );
    player.send({ type: "resign" });
    await until("the end", () =>
      player.messages.some(
        (m) => m.type === "state" && m.state.status === "finished",
      ),
    );
    player.send({ type: "rematch-offer" });
    const started = () =>
      player.messages.find((m) => m.type === "rematch-started");
    await until("the rematch", () => started() !== undefined);
    const { newGameId, seat } = started()!;
    if (!seat) throw new Error("no seat for the rematch");

    // The engine has answered; nobody has seen the board yet.
    await sleep(HOLD_MS * 1.2);
    expect(getSession(newGameId).gameState.history).toHaveLength(0);

    const next = await connect("user-ow-rematch", newGameId, seat.socketToken);
    expect(await next.msUntilPly(1)).toBeGreaterThanOrEqual(
      HOLD_MS - TIMER_SLACK_MS,
    );
    expect(bot.count("apply_move")).toBe(1);
  }, 30_000);

  it("a takeback to the start position plays the walks again, once", async () => {
    const { bot, player } = await startBotOpens("ow-takeback");
    await player.msUntilPly(1);

    player.plies.length = 0;
    const takenBackAt = Date.now();
    player.send({ type: "takeback-offer" });
    await player.msUntilPly(0, takenBackAt);
    // Asked again at the start position: nothing to take back, no new wait.
    await sleep(HOLD_MS * 0.8);
    player.send({ type: "takeback-offer" });

    const ms = await player.msUntilPly(1, takenBackAt);
    expect(ms).toBeGreaterThanOrEqual(HOLD_MS - TIMER_SLACK_MS);
    expect(ms).toBeLessThan(HOLD_MS * 1.7);
    expect(bot.count("apply_move")).toBe(2);
  }, 30_000);

  it("a game resigned during the wait gets no move", async () => {
    const { bot, player, session, answered } = await startBotOpens("ow-resign");
    await answered();
    player.send({ type: "resign" });
    await sleep(HOLD_MS * 1.3);
    expect(session().gameState.history).toHaveLength(0);
    expect(session().gameState.status).toBe("finished");
    expect(bot.count("apply_move")).toBe(0);
  }, 30_000);

  it("a game aborted during the wait gets no move and no forfeit", async () => {
    const { bot, game, session, answered } = await startBotOpens("ow-abort");
    await answered();
    const res = await fetch(`${baseUrl}/api/games/${game.gameId}/abort`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: game.token }),
    });
    expect(res.status).toBe(200);
    await sleep(HOLD_MS * 1.3);
    expect(session().gameState.history).toHaveLength(0);
    expect(session().gameState.result).toBeUndefined();
    expect(bot.count("apply_move")).toBe(0);
  }, 30_000);

  it("a bot client that comes back during the wait keeps the wait", async () => {
    const { bot, player, session, answered } =
      await startBotOpens("ow-back-early");
    await answered();
    bot.ws.close();
    await sleep(HOLD_MS * 0.3);
    const back = await attachBot("ow-back-early");
    expect(await player.msUntilPly(1)).toBeGreaterThanOrEqual(
      HOLD_MS - TIMER_SLACK_MS,
    );
    expect(back.count("apply_move")).toBe(1);
    expect(session().gameState.status).toBe("playing");
  }, 30_000);

  it("a bot client gone when the wait ends moves when it is back", async () => {
    const { bot, player, session, answered } =
      await startBotOpens("ow-back-late");
    await answered();
    bot.ws.close();
    await sleep(HOLD_MS * 1.3);
    expect(session().gameState.status).toBe("playing");
    expect(session().gameState.history).toHaveLength(0);

    const backAt = Date.now();
    const back = await attachBot("ow-back-late");
    expect(await player.msUntilPly(1, backAt)).toBeLessThan(HOLD_MS / 2);
    expect(back.count("apply_move")).toBe(1);
  }, 30_000);
});
