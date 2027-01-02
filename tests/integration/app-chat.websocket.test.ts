/**
 * The phone app has no chat (info/mobile-apps.md): the server sends it none and
 * takes none from it, and a player on the site who writes to it learns that.
 *
 * Uses Testcontainers for an ephemeral PostgreSQL, so this needs Docker.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { StartedTestContainer } from "testcontainers";
import { WebSocket } from "ws";
import type {
  GameCreateResponse,
  JoinGameResponse,
} from "../../shared/contracts/games";
import type {
  ChatChannel,
  ServerMessage,
} from "../../shared/contracts/websocket-messages";
import type { PartialGameConfiguration } from "../../server/games/store";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve> | null = null;
let baseUrl: string;

const SITE = "http://localhost:5173";
const ANDROID = "https://localhost";
const IPHONE = "capacitor://localhost";

const GAME_CONFIG: PartialGameConfiguration = {
  timeControl: { initialSeconds: 600, incrementSeconds: 0, preset: "rapid" },
  variant: "standard",
  randomStart: false,
  rated: false,
  boardWidth: 3,
  boardHeight: 3,
};

const post = async <T>(path: string, body: unknown): Promise<T> => {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.ok).toBe(true);
  return (await response.json()) as T;
};

/** A page with the game open. No token: a watcher. */
const open = async (gameId: string, origin: string, token = "") => {
  const ws = new WebSocket(
    `${baseUrl.replace("http", "ws")}/ws/games/${gameId}?token=${token}`,
    { headers: { Origin: origin } },
  );
  const received: ServerMessage[] = [];
  let changed = Promise.withResolvers<void>();
  ws.on("message", (data: Buffer) => {
    received.push(JSON.parse(data.toString()) as ServerMessage);
    changed.resolve();
    changed = Promise.withResolvers();
  });
  const count = (type: ServerMessage["type"]) =>
    received.filter((message) => message.type === type).length;
  const until = async (type: ServerMessage["type"], times = 1) => {
    const end = Date.now() + 5000;
    while (count(type) < times) {
      if (Date.now() > end) throw new Error(`no ${type}`);
      await Promise.race([changed.promise, Bun.sleep(100)]);
    }
  };
  await until("state");
  return {
    write: (channel: ChatChannel, text: string) =>
      ws.send(JSON.stringify({ type: "chat-message", channel, text })),
    /** What the page got of the chat, when the server has done all before this. */
    chat: async () => {
      const pongs = count("pong");
      ws.send(JSON.stringify({ type: "ping" }));
      await until("pong", pongs + 1);
      return received.flatMap((message) =>
        message.type === "chat-message"
          ? [message.text]
          : message.type === "chat-error"
            ? [message.code]
            : [],
      );
    },
    close: async () => {
      const closed = new Promise((done) => ws.on("close", done));
      ws.close();
      await closed;
    },
  };
};

/** A game of two players, each with a page from its own origin. */
const startGame = async (hostOrigin: string, joinerOrigin: string) => {
  const { gameId, socketToken } = await post<GameCreateResponse>("/api/games", {
    config: GAME_CONFIG,
    matchType: "friend",
    hostIsPlayer1: true,
  });
  const join = await post<JoinGameResponse>(`/api/games/${gameId}/join`, {});
  if (join.role !== "player") throw new Error("The joiner got no seat");
  const host = await open(gameId, hostOrigin, socketToken);
  const joiner = await open(gameId, joinerOrigin, join.socketToken);
  return { gameId, host, joiner, joinerToken: join.socketToken };
};

describe("chat and the phone app", () => {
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

  for (const app of [ANDROID, IPHONE])
    it(`tells the sender that the opponent has none (${app})`, async () => {
      const { host, joiner } = await startGame(SITE, app);
      host.write("game", "hello");
      expect(await host.chat()).toEqual(["OPPONENT_WITHOUT_CHAT"]);
      expect(await joiner.chat()).toEqual([]);
    });

  it("takes none from the app", async () => {
    const { host, joiner } = await startGame(SITE, ANDROID);
    joiner.write("game", "hello");
    expect(await joiner.chat()).toEqual(["INVALID_CHANNEL"]);
    expect(await host.chat()).toEqual([]);
  });

  it("goes to the opponent's page on the site, if there is one too", async () => {
    const { gameId, host, joiner, joinerToken } = await startGame(
      SITE,
      ANDROID,
    );
    const second = await open(gameId, SITE, joinerToken);
    host.write("game", "hello");
    expect(await host.chat()).toEqual(["hello"]);
    expect(await second.chat()).toEqual(["hello"]);
    expect(await joiner.chat()).toEqual([]);
  });

  it("stays as it was between two players on the site", async () => {
    const { host, joiner } = await startGame(SITE, SITE);
    host.write("game", "hello");
    expect(await host.chat()).toEqual(["hello"]);
    expect(await joiner.chat()).toEqual(["hello"]);
  });

  it("stays as it was while the opponent has no connection", async () => {
    const { host, joiner } = await startGame(SITE, ANDROID);
    await joiner.close();
    expect(await host.chat()).toEqual([]);
    host.write("game", "hello");
    expect(await host.chat()).toEqual(["hello"]);
  });

  it("leaves a watcher in the app out, and no sender learns of it", async () => {
    const { gameId } = await startGame(SITE, SITE);
    const writer = await open(gameId, SITE);
    const inApp = await open(gameId, IPHONE);
    writer.write("audience", "nice move");
    expect(await writer.chat()).toEqual(["nice move"]);
    expect(await inApp.chat()).toEqual([]);
    inApp.write("audience", "hello");
    expect(await inApp.chat()).toEqual(["INVALID_CHANNEL"]);
    expect(await writer.chat()).toEqual(["nice move"]);
  });
});
