/**
 * A deploy pause ends a rematch that a player never joined, in the process that
 * production runs (server/index.ts): the unit test
 * tests/game/pause-unjoined-rematch.test.ts calls the check itself, so it
 * cannot see whether anything ever starts it.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import {
  setupEphemeralDb,
  teardownEphemeralDb,
  type TestDbHandle,
} from "../setup-db";
import { DRAIN_SENTINEL_PATH } from "../../server/games/drain";
import type {
  GameCreateResponse,
  JoinGameResponse,
} from "../../shared/contracts/games";
import type { ServerMessage } from "../../shared/contracts/websocket-messages";

const CLOCK_AHEAD_FILE = join(tmpdir(), "clock-ahead");
let database: TestDbHandle;
let child: ReturnType<typeof Bun.spawn>;
let base = "";

beforeAll(async () => {
  rmSync(DRAIN_SENTINEL_PATH, { force: true });
  writeFileSync(CLOCK_AHEAD_FILE, "0");
  database = await setupEphemeralDb();
  const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
  const port = probe.port!;
  await probe.stop(true);
  base = `http://127.0.0.1:${port}`;
  const path = (relative: string) =>
    new URL(relative, import.meta.url).pathname;
  child = Bun.spawn(
    [
      "bun",
      "--preload",
      path("../fixtures/shifted-clock.ts"),
      path("../../server/index.ts"),
    ],
    {
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: String(port),
        DATABASE_URL: database.connectionUrl,
        FRONTEND_URL: "http://localhost:5173",
        CLOCK_AHEAD_FILE,
      },
      stdout: "ignore",
      stderr: "inherit",
    },
  );
  for (let n = 0; ; n++) {
    if (await fetch(`${base}/api/games/drain`).catch(() => null)) break;
    if (n === 200) throw new Error("the server did not start");
    await Bun.sleep(100);
  }
}, 120_000);

afterAll(async () => {
  child?.kill();
  await child?.exited;
  rmSync(DRAIN_SENTINEL_PATH, { force: true });
  await teardownEphemeralDb(database.container);
}, 60_000);

const post = async <T>(path: string, body: unknown): Promise<T> => {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.ok).toBe(true);
  return (await response.json()) as T;
};

const invite = () =>
  post<GameCreateResponse>("/api/games", {
    config: {
      timeControl: {
        initialSeconds: 600,
        incrementSeconds: 0,
        preset: "rapid",
      },
      variant: "standard",
      randomStart: false,
      rated: false,
      boardWidth: 3,
      boardHeight: 3,
    },
    matchType: "friend",
    hostIsPlayer1: true,
  });

const joinInvite = async (gameId: string) => {
  const joined = await post<JoinGameResponse>(`/api/games/${gameId}/join`, {});
  if (joined.role !== "player") throw new Error("The joiner got no seat");
  return joined.socketToken;
};

const openSeat = async (gameId: string, socketToken: string) => {
  const ws = new WebSocket(
    `${base.replace("http", "ws")}/ws/games/${gameId}?token=${socketToken}`,
    { headers: { Origin: "http://localhost:5173" } },
  );
  const messages: ServerMessage[] = [];
  ws.on("message", (data: Buffer) =>
    messages.push(JSON.parse(data.toString()) as ServerMessage),
  );
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  /** The first message, old or new, that fits. */
  const find = async <T>(
    pick: (message: ServerMessage) => T | undefined,
  ): Promise<T> => {
    for (let n = 0; n < 150; n++) {
      for (const message of messages) {
        const found = pick(message);
        if (found !== undefined) return found;
      }
      await Bun.sleep(100);
    }
    throw new Error(`not in: ${messages.map((m) => m.type).join(" ")}`);
  };
  return {
    find,
    send: (message: unknown) => ws.send(JSON.stringify(message)),
    result: () =>
      find((message) =>
        message.type === "state" && message.state.status === "finished"
          ? message.state.result
          : undefined,
      ),
  };
};

const gamesInFlight = async () => {
  const answer = await fetch(`${base}/api/games/drain`);
  return ((await answer.json()) as { gamesInFlight: number }).gamesInFlight;
};

test("the pause ends the rematch, tells both players, and keeps an invite", async () => {
  const first = await invite();
  const guestToken = await joinInvite(first.gameId);
  const host = await openSeat(first.gameId, first.socketToken);
  const guest = await openSeat(first.gameId, guestToken);
  host.send({ type: "resign" });
  await host.result();
  await guest.result();
  host.send({ type: "rematch-offer" });
  await guest.find((m) => (m.type === "rematch-offer" ? true : undefined));
  guest.send({ type: "rematch-accept" });
  const started = (seat: typeof host) =>
    seat.find((m) => (m.type === "rematch-started" ? m : undefined));
  const forHost = await started(host);
  const forGuest = await started(guest);

  // The host opens the rematch, the guest does not. The seats have swapped, so
  // the guest is player 1.
  const waiting = await openSeat(forHost.newGameId, forHost.seat!.socketToken);
  await waiting.find((m) => (m.type === "state" ? true : undefined));
  const open = await invite();
  expect(await gamesInFlight()).toBe(2);

  writeFileSync(DRAIN_SENTINEL_PATH, "");
  writeFileSync(CLOCK_AHEAD_FILE, "61000");
  const ending = { reason: "aborted" as const, notJoined: [1 as const] };
  expect(await waiting.result()).toEqual(ending);
  expect(await gamesInFlight()).toBe(1);

  const late = await openSeat(forGuest.newGameId, forGuest.seat!.socketToken);
  expect(await late.result()).toEqual(ending);
  late.send({
    type: "submit-move",
    move: { actions: [{ type: "cat", target: [1, 0] }] },
  });
  const refusal = await late.find((m) =>
    m.type === "error"
      ? m.message
      : m.type === "move-refused"
        ? m.reason
        : undefined,
  );
  expect(refusal).toBe("Game has already finished");

  // The friend may still come, and the game with them holds the pause.
  await joinInvite(open.gameId);
  expect(await gamesInFlight()).toBe(1);
}, 40_000);
