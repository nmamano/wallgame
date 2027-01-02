/**
 * The deletion of an account (server/account-deletion.ts): what goes, what stays,
 * what a stop halfway leaves, and Kinde's answers. The games in memory have
 * their own file, account-deletion-games.test.ts.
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
import { type FakeAnswer, startFakeKinde } from "../fake-kinde";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";

const SITE = "http://localhost:5173";
const DAY_MS = 24 * 60 * 60 * 1000;

let container: StartedTestContainer | undefined;
let kinde: ReturnType<typeof startFakeKinde>;
let app: ReturnType<typeof import("../../server/app").createApp>["app"];
let db: typeof import("../../server/db").db;
let deletion: typeof import("../../server/account-deletion");
let deletedLogins: typeof import("../../server/deleted-logins");
let sessions: typeof import("../../server/app-sessions");
let ensureUserExists: typeof import("../../server/db/user-helpers").ensureUserExists;
let table: typeof import("../../server/db/schema/account-deletions").accountDeletionsTable;

beforeAll(async () => {
  kinde = startFakeKinde();
  ({ container } = await setupEphemeralDb());
  ({ db } = await import("../../server/db"));
  app = (await import("../../server/app")).createApp().app;
  deletion = await import("../../server/account-deletion");
  deletedLogins = await import("../../server/deleted-logins");
  sessions = await import("../../server/app-sessions");
  ({ ensureUserExists } = await import("../../server/db/user-helpers"));
  ({ accountDeletionsTable: table } =
    await import("../../server/db/schema/account-deletions"));
}, 120_000);
afterAll(async () => {
  await kinde.stop();
  await teardownEphemeralDb(container);
}, 60_000);

let count = 0;
let login: string;
let userId: number;
let quiet: { mockRestore: () => void }[];
beforeEach(async () => {
  kinde.reset();
  // An unfinished one of the test before would be swept here too.
  await db.delete(table);
  login = `kp_victim_${++count}`;
  userId = await ensureUserExists({ id: login });
  quiet = [
    spyOn(console, "error").mockImplementation(() => undefined),
    spyOn(console, "warn").mockImplementation(() => undefined),
    spyOn(console, "info").mockImplementation(() => undefined),
  ];
});
afterEach(() => {
  for (const spy of quiet) spy.mockRestore();
});

const rowOf = async (id = userId) =>
  (await db.select().from(table).where(eq(table.userId, id)))[0];
const isFinished = async (id = userId) => {
  const row = await rowOf(id);
  return !!row.accountDeletedAt && !!row.kindeDeletedAt;
};
const accountExists = async (id = userId) =>
  (await db.execute(sql`SELECT 1 FROM users WHERE user_id = ${id}`)).length > 0;
const requestDeletion = (headers: Record<string, string>) =>
  app.request("/api/account/delete", { method: "POST", headers });
const bySite = (id = login) => ({ origin: SITE, "x-test-user-id": id });

// --- Everything that the database has of a player ----------------------------

/** One row in each table that refers to a user. */
const fill = async (id: number, name: string, browser: string) => {
  await db.execute(sql`
    UPDATE users SET display_name = lower(${name}),
      capitalized_display_name = ${name} WHERE user_id = ${id}`);
  await db.execute(sql`
    INSERT INTO saved_puzzles (id, display_name, sort_index, config)
    VALUES ('p1', 'One', 1, '{}') ON CONFLICT DO NOTHING`);
  for (const statement of [
    sql`INSERT INTO user_pawn_settings VALUES (${id}, 'cat', 'cat1')`,
    sql`INSERT INTO user_variant_settings VALUES (${id}, 'standard', '{}')`,
    sql`INSERT INTO ratings (user_id, variant, time_control)
        VALUES (${id}, 'standard', 'blitz')`,
    sql`INSERT INTO global_ratings (user_id) VALUES (${id})`,
    sql`INSERT INTO puzzle_votes (user_id, puzzle_id, value) VALUES (${id}, 'p1', 1)`,
    sql`INSERT INTO campaign_progress (user_id, level_id) VALUES (${id}, '1')`,
    sql`INSERT INTO campaign_level_completions (user_id, level_id) VALUES (${id}, '1')`,
    sql`INSERT INTO scripted_puzzle_completions (user_id, puzzle_id) VALUES (${id}, '1')`,
    sql`INSERT INTO name_reports (user_id, name) VALUES (${id}, lower(${name}))`,
  ])
    await db.execute(statement);
  await sessions.createAppSession(id);
  await seats(`own-${id}`, [{ id, name, browser }]);
  await seats(`guest-${id}`, [{ name: "Guest Otter", browser }]);
};

const seats = async (
  game: string,
  players: { id?: number; name: string; browser: string | null }[],
) => {
  await db.execute(sql`
    INSERT INTO games (game_id, variant, time_control, rated, match_type,
      board_width, board_height, started_at)
    VALUES (${game}, 'standard', 'blitz', false, 'friend', 8, 8, now())`);
  for (const [n, { id, name, browser }] of players.entries())
    await db.execute(sql`
      INSERT INTO game_players (game_id, player_order, player_role,
        player_config_type, display_name, user_id, anonymous_id, rating_at_start,
        outcome_rank, outcome_reason)
      VALUES (${game}, ${n + 1}, 'host', 'you', ${name}, ${id ?? null},
        ${browser}, 1500, ${n + 1}, 'capture')`);
};

/** Each row of each table, as text. */
const everyRow = async (): Promise<string[]> => {
  const tables = await db.execute<{ name: string }>(sql`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
  const rows = await Promise.all(
    tables.map(async ({ name }) =>
      (
        await db.execute<{ row: string }>(
          sql`SELECT to_jsonb(t)::text AS row FROM ${sql.identifier(name)} t`,
        )
      ).map(({ row }) => `${name}: ${row}`),
    ),
  );
  return rows.flat().sort();
};

describe("what goes and what stays", () => {
  const BROWSER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const OTHER_BROWSER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  test("nothing of the player is left, and nobody else changes", async () => {
    const other = await ensureUserExists({ id: "kp_bystander" });
    await fill(userId, "Victim_Name", BROWSER);
    await fill(other, "Bystander", OTHER_BROWSER);
    await seats("both", [
      { id: userId, name: "Victim_Name", browser: BROWSER },
      { id: other, name: "Bystander", browser: OTHER_BROWSER },
    ]);
    // The other account has also played in the player's browser.
    await seats("shared", [{ id: other, name: "Bystander", browser: BROWSER }]);

    // Each reference to users, from the database itself: a new table fails here
    // until `fill` has a row for it.
    const references = await db.execute<{ name: string; column: string }>(sql`
      SELECT c.conrelid::regclass::text AS name, a.attname AS column
      FROM pg_constraint c JOIN pg_attribute a
        ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass`);
    expect(references.length).toBeGreaterThanOrEqual(12);
    const counts = (id: number) =>
      Promise.all(
        references.map(async ({ name, column }) => {
          const [{ n }] = await db.execute<{ n: number }>(sql`
            SELECT count(*)::int AS n FROM ${sql.identifier(name)}
            WHERE ${sql.identifier(column)} = ${id}`);
          return `${name} ${n > 0}`;
        }),
      );
    expect(await counts(userId)).toEqual(
      references.map(({ name }) => `${name} true`),
    );

    const before = await everyRow();
    expect(await deletion.deleteAccount(login)).toBe("deleted");
    const after = await everyRow();

    expect(await counts(userId)).toEqual(
      references.map(({ name }) => `${name} false`),
    );
    const own = after.filter((row) => row.includes(login));
    expect(own).toHaveLength(1);
    expect(own[0]).toStartWith("account_deletions: ");
    expect(after.join("\n")).not.toMatch(/victim_name/i);
    // The browser id stays only in the seat of the other account.
    expect(after.filter((row) => row.includes(BROWSER))).toEqual(
      before.filter(
        (row) => row.includes('"game_id": "shared"') && row.includes(BROWSER),
      ),
    );
    // Every changed or lost row was the player's, or a guest seat of theirs.
    const kept = new Set(after);
    for (const row of before.filter((line) => !kept.has(line)))
      expect(row).toMatch(new RegExp(`"user_id": ${userId}[,}]|${BROWSER}`));
    const seat = after.find(
      (row) =>
        row.startsWith("game_players: ") &&
        row.includes('"game_id": "both"') &&
        row.includes('"player_order": 1'),
    );
    expect(seat).toContain('"display_name": "Deleted player"');
    expect(seat).toContain('"rating_at_start": 1500');
  });
});

describe("the rebuild of the ratings", () => {
  test("refuses when a rated game has lost an account", async () => {
    const rebuild = async () => {
      const script = Bun.spawn(
        ["bun", "scripts/backfill-global-ratings.ts", "--dry-run"],
        { env: process.env, stdout: "ignore", stderr: "pipe" },
      );
      const text = await new Response(script.stderr).text();
      return [await script.exited, /deleted account/.exec(text)?.[0] ?? text];
    };
    expect(await rebuild()).toEqual([0, ""]);
    await seats("rated", [{ id: userId, name: "Victim", browser: null }]);
    await db.execute(
      sql`UPDATE games SET rated = true WHERE game_id = 'rated'`,
    );
    await deletion.deleteAccount(login);
    expect(await rebuild()).toEqual([1, "deleted account"]);
  });
});

describe("afterwards", () => {
  test("the login is nobody, and makes no new account", async () => {
    const token = await sessions.createAppSession(userId);
    const ticket = await sessions.createTicket(token);
    expect(await deletion.deleteAccount(login)).toBe("deleted");

    const me = await app.request("/api/me", { headers: bySite() });
    expect(await me.json()).toEqual({ user: null });
    const settings = await app.request("/api/settings", { headers: bySite() });
    expect(settings.status).toBe(401);
    const bearer = { authorization: `Bearer ${token}` };
    expect((await app.request("/api/me", { headers: bearer })).status).toBe(
      401,
    );
    expect(await sessions.userOfTicket(ticket!)).toBeNull();
    // A request that passed the check before the deletion.
    const late = ensureUserExists({ id: login });
    expect(late).rejects.toBeInstanceOf(deletedLogins.DeletedLoginError);
    await late.catch(() => undefined);
    expect(await accountExists()).toBe(false);
  });

  test("a second request says how far it is, and does not fail", async () => {
    kinde.answers.push("busy");
    expect(await deletion.deleteAccount(login)).toBe("finishing");
    expect(await deletion.deleteAccount(login)).toBe("finishing");
    await deletion.sweepDeletions();
    expect(await deletion.deleteAccount(login)).toBe("deleted");
  });

  test("two requests at once are one deletion", async () => {
    const both = [login, login].map((id) => deletion.deleteAccount(id));
    expect(await Promise.all(both)).toEqual(["deleted", "deleted"]);
    expect(kinde.asked).toEqual([login]);
  });

  test("the login goes after 7 days, the row after 100", async () => {
    await deletion.deleteAccount(login);
    const now = Date.now();
    await deletion.sweepDeletions(now + 6 * DAY_MS);
    expect((await rowOf()).authUserId).toBe(login);
    await deletion.sweepDeletions(now + 8 * DAY_MS);
    expect((await rowOf()).authUserId).toBeNull();
    expect(deletedLogins.isDeletedLogin(login)).toBe(false);
    await deletion.sweepDeletions(now + 101 * DAY_MS);
    expect(await rowOf()).toBeUndefined();
  });
});

describe("a stop halfway", () => {
  /** The insert of the order gives `answer`; every other insert is real. */
  const orderGives = (answer: () => Promise<unknown>) => {
    const real = db.insert.bind(db);
    return spyOn(db, "insert").mockImplementation(((into: unknown) =>
      into === table
        ? {
            values: () => ({
              onConflictDoNothing: () => ({ returning: answer }),
            }),
          }
        : real(into as typeof table)) as never);
  };

  test("nothing is deleted when the order is not written", async () => {
    const spy = orderGives(() => Promise.reject(new Error("no database")));
    const response = await requestDeletion(bySite());
    spy.mockRestore();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Nothing was deleted. Please try again.",
    });
    expect(await rowOf()).toBeUndefined();
    expect(deletedLogins.isDeletedLogin(login)).toBe(false);
    const settings = await app.request("/api/settings", { headers: bySite() });
    expect(settings.status).toBe(200);
  });

  // Real faults of Postgres: only their errors hold the values of the query.
  for (const [fault, breaks, repairs] of [
    [
      "the order is refused",
      "ALTER TABLE account_deletions ADD CONSTRAINT no CHECK (user_id < 0) NOT VALID",
      "ALTER TABLE account_deletions DROP CONSTRAINT no",
    ],
    [
      "the table of the orders is away",
      "ALTER TABLE account_deletions RENAME TO is_away",
      "ALTER TABLE is_away RENAME TO account_deletions",
    ],
    [
      "the table of the logins is away",
      "ALTER TABLE user_auth RENAME TO is_away",
      "ALTER TABLE is_away RENAME TO user_auth",
    ],
  ]) {
    test(`the log names the fault and not the login: ${fault}`, async () => {
      const log: string[] = [];
      spyOn(console, "error").mockImplementation((...args: unknown[]) => {
        log.push(args.map((arg) => Bun.inspect(arg, { depth: 8 })).join(" "));
      });
      await db.execute(sql.raw(breaks));
      const response = await requestDeletion(bySite());
      await db.execute(sql.raw(repairs));
      expect(response.status).toBe(500);
      expect(log.join("\n")).toContain("DatabaseError");
      expect(log.join("\n")).not.toContain(login);
      expect(await accountExists()).toBe(true);
    });
  }

  test("the answer is lost, but the order is written: it goes on", async () => {
    await db
      .insert(table)
      .values({ userId, authUserId: login, requestedAt: new Date() });
    const spy = orderGives(() => Promise.reject(new Error("connection lost")));
    expect(await deletion.deleteAccount(login)).toBe("deleted");
    spy.mockRestore();
  });

  test("an old row with the same number is not the order", async () => {
    await db.insert(table).values({
      userId,
      authUserId: "kp_somebody_before",
      requestedAt: new Date(),
      accountDeletedAt: new Date(),
      kindeDeletedAt: new Date(),
    });
    const response = await requestDeletion(bySite());
    expect(await response.json()).toEqual({
      error: "Nothing was deleted. Please try again.",
    });
    expect(await accountExists()).toBe(true);
    // The player is not locked out of the account that still stands.
    const settings = await app.request("/api/settings", { headers: bySite() });
    expect(settings.status).toBe(200);
  });

  test("we cannot tell: it does not say that nothing was deleted", async () => {
    let select: { mockRestore: () => void } | undefined;
    const insert = orderGives(() => {
      // From here on, nothing can be read either.
      select = spyOn(db, "select").mockImplementation(() => {
        throw new Error("no database");
      });
      return Promise.reject(new Error("no database"));
    });
    const response = await requestDeletion(bySite());
    insert.mockRestore();
    select?.mockRestore();
    expect(await response.json()).toEqual({
      error: "Something went wrong. Please look again in a few minutes.",
    });
  });

  test("our data: the login is refused at once, the sweep ends it", async () => {
    const token = await sessions.createAppSession(userId);
    const ticket = await sessions.createTicket(token);
    // Both are good without the order: the account and its session still stand.
    const statuses = async () => [
      (await app.request("/api/settings", { headers: bySite() })).status,
      (
        await app.request("/api/settings", {
          headers: { authorization: `Bearer ${token}` },
        })
      ).status,
    ];
    expect(await statuses()).toEqual([200, 200]);
    const spy = spyOn(db, "transaction").mockRejectedValue(
      new Error("no database"),
    );
    expect(await deletion.deleteAccount(login)).toBe("finishing");
    spy.mockRestore();
    expect(await accountExists()).toBe(true);
    expect(kinde.asked).toEqual([]);
    expect(await statuses()).toEqual([401, 401]);
    const socket = await app.request(`/ws/games/none?ticket=${ticket}`, {
      headers: { origin: SITE },
    });
    expect(socket.status).toBe(401);
    await deletion.sweepDeletions();
    expect(await accountExists()).toBe(false);
    expect(await isFinished()).toBe(true);
  });

  test("a new process knows the login before its first request", async () => {
    kinde.answers.push("busy");
    await deletion.deleteAccount(login);
    deletedLogins.forgetDeletedLogin(login);
    await deletion.loadDeletedLogins();
    expect(deletedLogins.isDeletedLogin(login)).toBe(true);
  });

  test("one row that fails does not stop the others", async () => {
    const second = `${login}_b`;
    const secondId = await ensureUserExists({ id: second });
    kinde.setTokens("refused");
    await deletion.deleteAccount(login);
    await deletion.deleteAccount(second);
    kinde.setTokens("given");
    kinde.answers.push("fault");
    await deletion.sweepDeletions();
    expect(kinde.asked).toEqual([login, second]);
    expect(await isFinished()).toBe(false);
    expect(await isFinished(secondId)).toBe(true);
  });
});

describe("Kinde's answers", () => {
  // Each: the answers in order, and if the login counts as deleted after each.
  const cases: [string, [FakeAnswer, boolean][]][] = [
    ["yes", [["ok", true]]],
    [
      "no answer, then it does not know the user",
      [
        ["silent", false],
        ["unknown", true],
      ],
    ],
    [
      "a fault, then it does not know the user",
      [
        ["fault", false],
        ["unknown", true],
      ],
    ],
    [
      "it never knew the user: a person must look",
      [
        ["unknown", false],
        ["unknown", false],
        ["unknown", false],
      ],
    ],
    [
      "a clear no, then it does not know the user",
      [
        ["no", false],
        ["unknown", false],
      ],
    ],
    // The no is about its own call, not about the one without an answer.
    [
      "no answer, a clear no, then it does not know the user",
      [
        ["silent", false],
        ["busy", false],
        ["unknown", true],
      ],
    ],
    // The page at the end of the redirect says yes.
    [
      "a redirect is a clear no",
      [
        ["moved", false],
        ["unknown", false],
      ],
    ],
    [
      "a clear no, then yes",
      [
        ["busy", false],
        ["ok", true],
      ],
    ],
  ];
  test.each(cases)("%s", async (_name, answers) => {
    for (const [n, [answer, done]] of answers.entries()) {
      kinde.answers.push(answer);
      if (n === 0) await deletion.deleteAccount(login);
      else await deletion.sweepDeletions();
      expect(await isFinished()).toBe(done);
      expect(await accountExists()).toBe(false);
    }
    expect(kinde.asked).toEqual(answers.map(() => login));
  });

  test.each(["refused", "moved"] as const)(
    "a token that is %s: there was no call, so nothing is marked",
    async (tokens) => {
      kinde.setTokens(tokens);
      expect(await deletion.deleteAccount(login)).toBe("finishing");
      expect((await rowOf()).kindeUnansweredSince).toBeNull();
      expect(kinde.asked).toEqual([]);
    },
  );

  test("the call is marked while it waits, and runs only once", async () => {
    let marked: Date | null = null;
    kinde.whileItWaits(async () => {
      marked = (await rowOf()).kindeUnansweredSince;
      // A sweep, and a sign-in, in the same moment. Not awaited: they wait too.
      void deletion.sweepDeletions();
      void deletion.continueDeletion(login);
      await Bun.sleep(50);
    });
    expect(await deletion.deleteAccount(login)).toBe("deleted");
    expect(marked).toBeInstanceOf(Date);
    expect(kinde.asked).toEqual([login]);
  });
});

describe("after a restore of an older database", () => {
  test("only the old account with that number goes, and Kinde is not asked", async () => {
    // The restored database has the account again, and the row says when the
    // deletion was ordered. The runbook adds it with no login and no date.
    await db.insert(table).values({
      userId,
      requestedAt: new Date(),
      kindeDeletedAt: new Date(Date.now() - 20 * DAY_MS),
    });
    await deletion.sweepDeletions();
    expect(await accountExists()).toBe(false);
    expect(await isFinished()).toBe(true);
    expect(kinde.asked).toEqual([]);
  });

  test("the order stays, however old, until the account is gone", async () => {
    const longAgo = new Date(Date.now() - 200 * DAY_MS);
    await db
      .insert(table)
      .values({ userId, requestedAt: longAgo, kindeDeletedAt: longAgo });
    const spy = spyOn(db, "transaction").mockRejectedValue(
      new Error("no database"),
    );
    await deletion.sweepDeletions();
    spy.mockRestore();
    expect(await rowOf()).toBeDefined();
    await deletion.sweepDeletions();
    expect(await accountExists()).toBe(false);
  });
});

describe("the route", () => {
  test("deletes for a player of the site and of the app", async () => {
    const site = await requestDeletion(bySite());
    expect([site.status, await site.json()]).toEqual([
      200,
      { status: "deleted" },
    ]);
    expect(site.headers.getSetCookie().join()).toContain("access_token=;");
    const id = await ensureUserExists({ id: `${login}_app` });
    const token = await sessions.createAppSession(id);
    const fromApp = await requestDeletion({
      origin: "capacitor://localhost",
      authorization: `Bearer ${token}`,
    });
    expect(await fromApp.json()).toEqual({ status: "deleted" });
    expect(kinde.asked).toEqual([login, `${login}_app`]);
  });

  test("refuses a guest, a foreign site, and a server without the key", async () => {
    expect((await requestDeletion({ origin: SITE })).status).toBe(401);
    for (const origin of ["https://evil.example", "https://localhost", "null"])
      expect((await requestDeletion({ ...bySite(), origin })).status).toBe(403);
    const secret = process.env.KINDE_M2M_CLIENT_SECRET;
    delete process.env.KINDE_M2M_CLIENT_SECRET;
    expect((await requestDeletion(bySite())).status).toBe(503);
    process.env.KINDE_M2M_CLIENT_SECRET = secret;
    expect(await rowOf()).toBeUndefined();
    expect(await accountExists()).toBe(true);
  });
});
