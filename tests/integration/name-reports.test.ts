/**
 * A reported name: who it belongs to, and how a replaced name goes away at every
 * place that has it, also while the player connects, plays and types a new one.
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
import postgres from "postgres";
import type { StartedTestContainer } from "testcontainers";
import type { Move, PlayerId } from "../../shared/domain/game-types";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";

const DAY = 24 * 60 * 60 * 1000;
const REMOVED = "Name removed";

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve>;
let connectionUrl: string;
let db: typeof import("../../server/db").db;
let store: typeof import("../../server/games/store");
let names: typeof import("../../server/name-reports");
let table: typeof import("../../server/db/name-reports");
let persistCompletedGame: typeof import("../../server/games/persistence").persistCompletedGame;
let ensureUserExists: typeof import("../../server/db/user-helpers").ensureUserExists;
let nameReports: typeof import("../../server/db/schema/name-reports").nameReportsTable;

beforeAll(async () => {
  ({ container, connectionUrl } = await setupEphemeralDb());
  ({ db } = await import("../../server/db"));
  store = await import("../../server/games/store");
  const { app, websocket } = (await import("../../server/app")).createApp();
  server = Bun.serve({ port: 0, fetch: app.fetch, websocket });
  names = await import("../../server/name-reports");
  table = await import("../../server/db/name-reports");
  ({ persistCompletedGame } = await import("../../server/games/persistence"));
  ({ ensureUserExists } = await import("../../server/db/user-helpers"));
  ({ nameReportsTable: nameReports } =
    await import("../../server/db/schema/name-reports"));
}, 120_000);
afterAll(async () => {
  await server.stop(true);
  await teardownEphemeralDb(container);
}, 60_000);

let count = 0;
let login: string;
let account: number;
/** The reported name of this test, as the player writes it. */
let bad: string;
let printed: string[];
let quiet: { mockRestore: () => void }[];
beforeEach(async () => {
  await db.delete(nameReports);
  count += 1;
  login = `kp_reported_${count}`;
  bad = `Bad Name ${count}`;
  printed = [];
  quiet = (["error", "warn", "info", "log"] as const).map((level) =>
    spyOn(console, level).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(" "));
    }),
  );
  account = await ensureUserExists({ id: login });
  expect((await choose(bad)).status).toBe(200);
});
afterEach(() => {
  for (const spy of quiet) spy.mockRestore();
});

const send = (
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(new URL(path, server.url), {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const choose = (displayName: string, as = login) =>
  send(
    "PUT",
    "/api/settings/display-name",
    { displayName },
    {
      "x-test-user-id": as,
    },
  );
/** Each test has a network of its own, for the limit. */
const report = (where: unknown) =>
  send("POST", "/api/names/report", where, {
    "x-forwarded-for": `192.0.2.${count}`,
  });

const rows = () => db.select().from(nameReports);
const nameNow = async (userId = account) => {
  const [row] = await db.execute<{ name: string; locked: boolean }>(sql`
    SELECT capitalized_display_name AS name, name_locked AS locked
    FROM users WHERE user_id = ${userId}`);
  return row;
};
const savedNames = async (game: string) =>
  (
    await db.execute<{ name: string }>(sql`
      SELECT display_name AS name FROM game_players
      WHERE game_id = ${game} ORDER BY player_order`)
  ).map(({ name }) => name);

const game = (hostDisplayName = bad) => {
  const { session } = store.createGameSession({
    config: {
      boardHeight: 3,
      boardWidth: 3,
      rated: false,
      variant: "standard",
      timeControl: {
        initialSeconds: 180,
        incrementSeconds: 0,
        preset: "blitz",
      },
    },
    matchType: "friend",
    hostDisplayName,
    hostIsPlayer1: true,
    hostAuthUserId: login,
  });
  store.joinGameSession({ id: session.id });
  return session;
};
const turn = (id: string, playerId: PlayerId, actions: Move["actions"]) =>
  store.applyPlayerMove({
    id,
    playerId,
    move: { actions },
    timestamp: Date.now(),
  });
const playToTheEnd = (id: string) => {
  turn(id, 1, [
    { type: "mouse", target: [1, 0] },
    { type: "mouse", target: [1, 1] },
  ]);
  turn(id, 2, [
    { type: "wall", target: [2, 0], wallOrientation: "horizontal" },
    { type: "wall", target: [2, 1], wallOrientation: "horizontal" },
  ]);
  turn(id, 1, [
    { type: "mouse", target: [0, 1] },
    { type: "mouse", target: [0, 2] },
  ]);
};
const pastGame = async (name = bad) => {
  const session = game(name);
  playToTheEnd(session.id);
  // Under another id, so that the server has it only in the database.
  const id = `past_${session.id}`;
  await persistCompletedGame({ ...session, id });
  return id;
};
/** PM's decision on the one report that there is. */
const replaceIt = async () => {
  const [row] = await rows();
  expect(await table.decideReport(row.reportId, "replace")).toBe(true);
};
const replaceName = async () => {
  await table.openReport(account);
  await replaceIt();
};

describe("a report", () => {
  test("counts for the account in the seat, and says nothing of who sent it", async () => {
    const { id } = game();
    // Two at the same moment.
    const answers = await Promise.all([
      report({ game: id, seat: 1 }),
      report({ game: id, seat: 1 }),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      userId: account,
      name: bad.toLowerCase(),
      reports: 2,
      decision: null,
    });
    // The log has the path and the time, so it must not have the game.
    expect(printed.join("\n")).toContain("/api/names/report");
    expect(printed.join("\n")).not.toContain(id);
  });

  test("of a past game goes to its seat, not to who has the name today", async () => {
    const id = await pastGame();
    expect((await choose(`New ${count}`)).status).toBe(200);
    const other = `kp_other_${count}`;
    const otherAccount = await ensureUserExists({ id: other });
    expect((await choose(bad, other)).status).toBe(200);

    await report({ game: id, seat: 1 });
    expect(await rows()).toMatchObject([{ userId: account }]);
    await replaceIt();
    await names.sweepNameReports();
    expect(await nameNow()).toEqual({ name: `New ${count}`, locked: false });
    expect((await nameNow(otherAccount)).name).toBe(bad);
    expect((await savedNames(id))[0]).toBe(REMOVED);
  });

  test("of the ranking finds the account by its name", async () => {
    await report({ player: bad.toUpperCase() });
    expect(await rows()).toMatchObject([{ userId: account }]);
  });

  test("of a guest, an unknown game and a removed name saves nothing", async () => {
    const { id } = game();
    const old = await pastGame(REMOVED);
    for (const where of [
      { game: id, seat: 2 },
      { game: "nothing", seat: 1 },
      { game: old, seat: 1 },
      { player: "nobody" },
    ])
      expect((await report(where)).status).toBe(200);
    expect(await rows()).toEqual([]);
  });

  test("the eleventh of one network in an hour is refused", async () => {
    for (let n = 0; n < 10; n++)
      expect((await report({ player: bad })).status).toBe(200);
    expect((await report({ player: bad })).status).toBe(429);
    expect(await rows()).toMatchObject([{ reports: 10 }]);
  });
});

interface Message {
  type: string;
  [key: string]: unknown;
}
const openSocket = async (path: string, as?: string) => {
  const url = new URL(path, server.url);
  url.protocol = "ws:";
  const headers = {
    origin: "http://localhost:5173",
    ...(as ? { "x-test-user-id": as } : {}),
  };
  const socket = new WebSocket(url, { headers } as unknown as string[]);
  const messages: Message[] = [];
  socket.onmessage = (event) =>
    messages.push(JSON.parse(String(event.data)) as Message);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  /** The messages of this type that come from now on. */
  const next = (type: string) => {
    const from = messages.length;
    return async () => {
      const found = () =>
        messages.slice(from).filter((message) => message.type === type);
      for (let n = 0; n < 300 && found().length === 0; n++) await Bun.sleep(5);
      return JSON.stringify(found());
    };
  };
  return { socket, next };
};

describe("an open page gets the new name", () => {
  test("in the game, in the live games and in the waiting games", async () => {
    const { id } = game();
    const config = store.getSession(id).config;
    store.createGameSession({
      config,
      matchType: "matchmaking",
      hostDisplayName: bad,
      hostAuthUserId: login,
    });
    const pages = await Promise.all([
      openSocket(`/ws/games/${id}`),
      openSocket("/ws/live-games"),
      openSocket("/ws/lobby"),
    ]);
    await Bun.sleep(50); // What each page gets when it opens.
    const news = [
      pages[0].next("match-status"),
      pages[1].next("upsert"),
      pages[2].next("games"),
    ];
    await replaceName();
    await names.sweepNameReports();
    const { name } = await nameNow();
    for (const wait of news) {
      const message = await wait();
      expect(message).toContain(name);
      expect(message).not.toContain(bad);
    }
    for (const { socket } of pages) socket.close();
  });

  test("a watcher chats under it", async () => {
    const host = `kp_host_${count}`;
    await ensureUserExists({ id: host });
    const { session } = store.createGameSession({
      config: store.getSession(game().id).config,
      matchType: "friend",
      hostDisplayName: "Host",
      hostAuthUserId: host,
    });
    store.joinGameSession({ id: session.id });
    const watcher = await openSocket(`/ws/games/${session.id}`, login);
    await replaceName();
    await names.sweepNameReports();
    const answer = watcher.next("chat-message");
    watcher.socket.send(
      JSON.stringify({ type: "chat-message", channel: "audience", text: "hi" }),
    );
    const message = await answer();
    expect(message).toContain((await nameNow()).name);
    expect(message).not.toContain(bad);
    watcher.socket.close();
  });
});

describe("a replaced name", () => {
  test("is nowhere any more, and the player cannot take it back", async () => {
    const past = await pastGame(bad.toUpperCase());
    const { id } = game();
    await replaceName();
    await names.sweepNameReports();

    const now = await nameNow();
    expect(now).toEqual({
      name: expect.stringMatching(/^Player_[a-z]{10}$/) as unknown as string,
      locked: true,
    });
    expect(store.getSession(id).players.host.displayName).toBe(now.name);
    expect((await savedNames(past))[0]).toBe(REMOVED);
    expect((await savedNames(past))[1]).toStartWith("Guest");
    for (const name of [bad, `Other ${count}`])
      expect((await choose(name)).status).toBe(403);
    const settings = await fetch(new URL("/api/settings", server.url), {
      headers: { "x-test-user-id": login },
    });
    // "Choose your name" cannot be closed, so it must not open.
    expect(await settings.json()).toMatchObject({
      hasChosenDisplayName: true,
      nameLocked: true,
    });

    // Done only when a later sweep has found nothing.
    expect(await rows()).toMatchObject([{ doneAt: null }]);
    await names.sweepNameReports();
    expect((await rows())[0].doneAt).toBeDate();
    expect((await nameNow()).name).toBe(now.name);
  });

  test("after an unlock the player takes another name, not this one", async () => {
    await replaceName();
    await names.sweepNameReports();
    expect(await table.unlockName(account)).toBe(true);
    expect(await table.unlockName(account)).toBe(false);
    expect((await choose(bad.toUpperCase())).status).toBe(403);
    expect((await choose(`Good ${count}`)).status).toBe(200);
  });

  test("a name that the player has changed already: today's name stays", async () => {
    const past = await pastGame();
    await table.openReport(account);
    expect((await choose(`Good ${count}`)).status).toBe(200);
    await replaceIt();
    await names.sweepNameReports();
    expect(await nameNow()).toEqual({ name: `Good ${count}`, locked: false });
    // Never today's name: it would say who the player is now.
    expect((await savedNames(past))[0]).toBe(REMOVED);
    expect((await choose(bad)).status).toBe(403);
  });

  test("a player who sits down with the name that was read before", async () => {
    await replaceName();
    await names.sweepNameReports();
    const { id } = game();
    await names.sweepNameReports();
    expect(await rows()).toMatchObject([{ doneAt: null }]);
    const { name } = await nameNow();
    expect(store.getSession(id).players.host.displayName).toBe(name);
    await names.sweepNameReports();
    expect((await rows())[0].doneAt).toBeDate();
  });

  test("a game whose save began after step 1, with the name", async () => {
    await replaceName();
    const saved = await pastGame(`Good ${count}`);
    const other = postgres(connectionUrl, { max: 1 });
    const release = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    // As persistence.ts: it holds the account until the seats are written.
    const save = () =>
      other.begin(async (tx) => {
        await tx`SELECT 1 FROM users WHERE user_id = ${account} FOR KEY SHARE`;
        await tx`UPDATE game_players SET display_name = ${bad}
          WHERE game_id = ${saved} AND player_order = 1`;
        held.resolve();
        await release.promise;
      });
    let saving: ReturnType<typeof save> | undefined;
    const transaction = db.transaction.bind(db);
    let steps = 0;
    const watch = spyOn(db, "transaction").mockImplementation(
      async (...args) => {
        steps += 1;
        if (steps === 2) {
          saving = save();
          await held.promise;
          setTimeout(() => release.resolve(), 100);
        }
        return transaction(...args);
      },
    );
    await names.sweepNameReports();
    watch.mockRestore();
    await saving;
    await other.end();
    expect(steps).toBe(2);
    expect((await savedNames(saved))[0]).toBe(REMOVED);
  });

  test("a request for the name in the same moment never brings it back", async () => {
    await replaceName();
    await Promise.all([
      names.sweepNameReports(),
      ...Array.from({ length: 8 }, () => choose(bad)),
    ]);
    await names.sweepNameReports();
    expect((await nameNow()).name).not.toBe(bad);
    expect((await nameNow()).locked).toBe(true);
  });

  test("a replacement that fails does not stop the others, and goes on later", async () => {
    await replaceName();
    const second = `kp_second_${count}`;
    const secondAccount = await ensureUserExists({ id: second });
    await choose(`Worse ${count}`, second);
    await table.openReport(secondAccount);
    const row = (await rows()).find(({ userId }) => userId === secondAccount)!;
    await table.decideReport(row.reportId, "replace");
    const rename = spyOn(db, "transaction").mockImplementationOnce(() =>
      Promise.reject(new Error("no database")),
    );
    await names.sweepNameReports();
    rename.mockRestore();
    const locked = async () => [
      (await nameNow()).locked,
      (await nameNow(secondAccount)).locked,
    ];
    expect((await locked()).filter(Boolean)).toHaveLength(1);
    await names.sweepNameReports();
    expect(await locked()).toEqual([true, true]);
  });
});

describe("the rows", () => {
  test("a name to keep stays, and new reports only count", async () => {
    await report({ player: bad });
    const [{ reportId }] = await rows();
    await table.decideReport(reportId, "keep");
    await report({ player: bad });
    await names.sweepNameReports();
    expect(await rows()).toMatchObject([{ decision: "keep", reports: 2 }]);
    expect((await nameNow()).name).toBe(bad);
    // A person can think again about "keep", and not about "replace".
    expect(await table.decideReport(reportId, "replace")).toBe(true);
    expect(await table.decideReport(reportId, "keep")).toBe(false);
  });

  test("they go 30 days after the decision, and an open one stays", async () => {
    await report({ player: bad });
    await names.sweepNameReports(Date.now() + 400 * DAY);
    expect(await rows()).toHaveLength(1);
    await replaceIt();
    // Not done, so it stays however old the decision is.
    await names.sweepNameReports(Date.now() + 31 * DAY);
    expect(await rows()).toHaveLength(1);
    await names.sweepNameReports(Date.now() + 29 * DAY);
    expect(await rows()).toHaveLength(1);
    await names.sweepNameReports(Date.now() + 31 * DAY);
    expect(await rows()).toEqual([]);
  });

  test("a name to keep goes 30 days after the decision too", async () => {
    await report({ player: bad });
    await table.decideReport((await rows())[0].reportId, "keep");
    await names.sweepNameReports(Date.now() + 29 * DAY);
    expect(await rows()).toHaveLength(1);
    await names.sweepNameReports(Date.now() + 31 * DAY);
    expect(await rows()).toEqual([]);
  });

  test("a new report after the replacement opens the question again", async () => {
    await replaceName();
    await names.sweepNameReports();
    await names.sweepNameReports();
    await table.saveReport(account, bad);
    expect(await rows()).toMatchObject([{ decision: null, reports: 1 }]);
  });
});

test("the command shows a stranger's name as data, and writes a decision", async () => {
  // Older names can have any sign: a new line would look like one more report.
  await db.execute(sql`
    UPDATE users SET capitalized_display_name = ${"x\n{}\u202E"}
    WHERE user_id = ${account}`);
  await table.openReport(account);
  const run = async (...args: string[]) => {
    const child = Bun.spawn(
      [process.execPath, "scripts/name-decision.ts", ...args],
      {
        env: { ...process.env, DATABASE_URL: connectionUrl },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    return {
      out: await new Response(child.stdout).text(),
      code: await child.exited,
    };
  };
  const shown = await run();
  expect(shown.out.trim().split("\n")).toHaveLength(1);
  expect(shown.out).toContain('"x\\n{}\\u202e"');
  const [{ reportId }] = await db
    .select()
    .from(nameReports)
    .where(eq(nameReports.userId, account));
  expect((await run(String(reportId), "replace")).code).toBe(0);
  expect((await run(String(reportId), "keep")).code).toBe(1);
  expect((await run("replace")).code).toBe(1);
  expect(await rows()).toMatchObject([{ decision: "replace" }]);
}, 30_000);
