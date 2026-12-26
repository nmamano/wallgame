/**
 * A game whose save fails must not give away who played it (board task
 * 859ec5e5): the browser ids of two guests stay out of the log and off the
 * wire, and the sign-in ids of two accounts stay off the wire.
 *
 * Real sockets and a real, broken table, because the leak was in what Drizzle
 * puts into its error, not in our code.
 */

import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { WebSocket } from "ws";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import type {
  GameCreateResponse,
  JoinGameResponse,
} from "../../shared/contracts/games";
import { moveFromStandardNotation } from "../../shared/domain/standard-notation";

const BOARD = 3;
const LOG_METHODS = ["log", "info", "warn", "error", "debug"] as const;

interface Player {
  headers: Record<string, string>;
  body: Record<string, string>;
}

const guest = (anonymousId: string): Player => ({
  headers: {},
  body: { anonymousId },
});
const account = (authUserId: string): Player => ({
  headers: { "x-test-user-id": authUserId },
  body: {},
});

const GUESTS = [
  "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
  "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",
];
const ACCOUNTS = ["privacy-account-one", "privacy-account-two"];

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let sql: ReturnType<typeof import("postgres")>;

beforeAll(async () => {
  const handle = await setupEphemeralDb();
  container = handle.container;
  sql = (await import("postgres")).default(handle.connectionUrl);
  const { createApp } = await import("../../server/app");
  const { ensureUserExists } = await import("../../server/db/user-helpers");
  for (const id of ACCOUNTS) {
    await ensureUserExists({
      id,
      given_name: id,
      family_name: "",
      email: "",
      picture: null,
    });
  }
  const { app, websocket } = createApp();
  server = Bun.serve({ fetch: app.fetch, websocket, port: 0 });
}, 120_000);

afterAll(async () => {
  await server?.stop(true);
  await sql?.end();
  await teardownEphemeralDb(container);
}, 60_000);

const post = async <T>(
  path: string,
  player: Player,
  body: Record<string, unknown>,
): Promise<T> => {
  const response = await fetch(`http://localhost:${server!.port}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...player.headers },
    body: JSON.stringify({ ...body, ...player.body }),
  });
  expect(response.ok).toBe(true);
  return (await response.json()) as T;
};

/** Plays a game to a win while `brokenTable` is away; all logs and messages. */
const finishWithBrokenTable = async (
  players: Player[],
  rated: boolean,
  brokenTable: string,
): Promise<{ log: string; wire: string }> => {
  const log: string[] = [];
  const wire: string[] = [];
  const spies = LOG_METHODS.map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      log.push(args.map((arg) => Bun.inspect(arg, { depth: 8 })).join(" "));
    }),
  );
  const sockets: WebSocket[] = [];
  try {
    const created = await post<GameCreateResponse>("/api/games", players[0], {
      config: {
        timeControl: {
          initialSeconds: 600,
          incrementSeconds: 0,
          preset: "rapid",
        },
        variant: "standard",
        randomStart: false,
        rated,
        boardWidth: BOARD,
        boardHeight: BOARD,
      },
      matchType: "friend",
      hostDisplayName: "One",
      hostIsPlayer1: true,
    });
    const joined = await post<JoinGameResponse>(
      `/api/games/${created.gameId}/join`,
      players[1],
      { displayName: "Two" },
    );
    if (joined.role !== "player") throw new Error("expected a seat");

    for (const [index, token] of [
      created.socketToken,
      joined.socketToken,
    ].entries()) {
      const socket = new WebSocket(
        `ws://localhost:${server!.port}/ws/games/${created.gameId}?token=${token}`,
        {
          headers: {
            Origin: "http://localhost:5173",
            ...players[index].headers,
          },
        },
      );
      socket.on("message", (data: Buffer) => wire.push(data.toString()));
      sockets.push(socket);
      await new Promise((resolve, reject) => {
        socket.on("open", resolve);
        socket.on("error", reject);
      });
    }

    const until = async (what: string, done: () => boolean): Promise<void> => {
      const end = Date.now() + 10_000;
      while (!done()) {
        if (Date.now() > end) throw new Error(`timeout: ${what}`);
        await Bun.sleep(20);
      }
    };
    const move = (seat: number, notation: string): void =>
      sockets[seat].send(
        JSON.stringify({
          type: "submit-move",
          move: moveFromStandardNotation(notation, BOARD),
        }),
      );
    const movesSeen = (): number =>
      log.filter((line) => line.includes("[ws] move processed")).length;

    move(0, "Cb3.Cb2");
    await until("the first move", () => movesSeen() === 1);
    move(1, ">a1");
    await until("the second move", () => movesSeen() === 2);
    await sql.unsafe(`ALTER TABLE ${brokenTable} RENAME TO is_away`);
    try {
      move(0, "Cc2.Cc1");
      await until("the failed write", () =>
        [...log, ...wire].some(
          (line) =>
            line.includes("[persistence] failed") ||
            line.includes('"type":"error"'),
        ),
      );
      // The last messages of the finish are on their way.
      await Bun.sleep(200);
    } finally {
      await sql.unsafe(`ALTER TABLE is_away RENAME TO ${brokenTable}`);
    }
  } finally {
    for (const socket of sockets) socket.close();
    for (const spy of spies) spy.mockRestore();
  }
  return { log: log.join("\n"), wire: wire.join("\n") };
};

describe("a finished game that cannot be stored", () => {
  it("keeps the browser ids of guests out of the log and off the wire", async () => {
    const { log, wire } = await finishWithBrokenTable(
      GUESTS.map(guest),
      false,
      "game_players",
    );
    for (const id of GUESTS) {
      expect(log).not.toContain(id);
      expect(wire).not.toContain(id);
    }
    // The line is there and names the fault: 42P01 is "no such table".
    expect(log).toContain("[persistence] failed after move");
    expect(log).toContain("code=42P01");
    expect(log).toContain("game_players");
  }, 30_000);

  it("keeps a failed rating write off the wire, and logs it", async () => {
    const { log, wire } = await finishWithBrokenTable(
      ACCOUNTS.map(account),
      true,
      "user_auth",
    );
    expect(wire).toContain("Move could not be applied");
    expect(wire).not.toContain("Failed query");
    for (const id of ACCOUNTS) expect(wire).not.toContain(id);
    expect(log).toContain("[persistence] failed during a move");
    expect(log).toContain("code=42P01");
  }, 30_000);
});
