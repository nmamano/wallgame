/**
 * One sign-in makes exactly one account, also when two requests create it at
 * the same time (board task f48aa0ba).
 *
 * Any signed-in request that finds no account yet makes it (getUserFromKinde),
 * and a page sends several at once. On 2026-12-04 two ran for one new sign-up
 * within 11 ms (one was the sign-in callback, which made accounts until
 * 2026-12-30). Each saw no account, each inserted a users row, and the second
 * sign-in row failed on its unique key: production kept a users row with no
 * sign-in identity, and the sign-up counted twice. These tests start the calls
 * together, on separate pool connections, so they reach the insert at the same
 * time.
 */
import { describe, it, beforeAll, afterAll, expect } from "bun:test";
import type { StartedTestContainer } from "testcontainers";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";
import type { UserType } from "@kinde-oss/kinde-typescript-sdk";

let container: StartedTestContainer | undefined;
let helpers: typeof import("../../server/db/user-helpers");
let dbModule: typeof import("../../server/db/index");
let schema: typeof import("../../server/db/schema/users");
let settingsSchema: typeof import("../../server/db/schema/user-settings");
let eq: typeof import("drizzle-orm").eq;

/** Parallel calls per test: well inside the pool's 10 connections. */
const PARALLEL = 6;

/** PARALLEL copies of one value, typed (Array(n).fill gives any[]). */
const times = <T>(value: T): T[] =>
  Array.from({ length: PARALLEL }, () => value);

const kindeUser = (id: string): UserType => ({
  id,
  given_name: "Race",
  family_name: "Test",
  email: `${id}@example.com`,
  picture: null,
});

beforeAll(async () => {
  const handle = await setupEphemeralDb();
  container = handle.container;
  helpers = await import("../../server/db/user-helpers");
  dbModule = await import("../../server/db/index");
  schema = await import("../../server/db/schema/users");
  settingsSchema = await import("../../server/db/schema/user-settings");
  eq = (await import("drizzle-orm")).eq;
}, 120_000);

afterAll(async () => {
  await teardownEphemeralDb(container);
}, 60_000);

/** The rows one identity owns: its sign-in rows, and users and settings. */
const rowsFor = async (authUserId: string) => {
  const { db } = dbModule;
  const auth = await db
    .select()
    .from(schema.userAuthTable)
    .where(eq(schema.userAuthTable.authUserId, authUserId));
  const userIds = auth.map((row) => row.userId);
  const settings = await db.select().from(settingsSchema.userSettingsTable);
  return {
    auth,
    settings: settings.filter((row) => userIds.includes(row.userId)),
  };
};

/**
 * Every users row with no sign-in identity: what the race left behind. Each
 * test compares with its own count from before its calls, so one failing test
 * does not fail the next.
 */
const orphanUserCount = async (): Promise<number> => {
  const { db } = dbModule;
  const users = await db.select().from(schema.usersTable);
  const auth = await db.select().from(schema.userAuthTable);
  const owned = new Set(auth.map((row) => row.userId));
  return users.filter((row) => !owned.has(row.userId)).length;
};

describe("sign-in find-or-create", () => {
  it("parallel ensureUserExists calls for one identity make one account", async () => {
    const id = "race-ensure";
    const orphansBefore = await orphanUserCount();
    const results = await Promise.allSettled(
      Array.from({ length: PARALLEL }, () =>
        helpers.ensureUserExists(kindeUser(id)),
      ),
    );

    // Every call succeeds: a loser must not fail the request.
    expect(results.map((r) => r.status)).toEqual(times("fulfilled"));
    const userIds = results.map((r) =>
      r.status === "fulfilled" ? r.value : -1,
    );
    // ...and every call gets the same account.
    expect(new Set(userIds).size).toBe(1);

    const rows = await rowsFor(id);
    expect(rows.auth).toHaveLength(1);
    expect(rows.auth[0].userId).toBe(userIds[0]);
    expect(rows.settings).toHaveLength(1);
    expect(await orphanUserCount()).toBe(orphansBefore);
  });

  it("the first requests of the page at the same time make one account", async () => {
    // The production shape: each of them finds no account yet.
    const id = "race-first-requests";
    const orphansBefore = await orphanUserCount();
    const infos = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        helpers.getUserFromKinde(kindeUser(id)),
      ),
    );

    const rows = await rowsFor(id);
    expect(rows.auth).toHaveLength(1);
    expect(infos.map((info) => info.userId)).toEqual(
      times(rows.auth[0].userId),
    );
    expect(rows.settings).toHaveLength(1);
    expect(await orphanUserCount()).toBe(orphansBefore);
  });

  it("a second sign-in of an existing account makes no new rows", async () => {
    const id = "race-existing";
    const first = await helpers.ensureUserExists(kindeUser(id));
    const again = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        helpers.ensureUserExists(kindeUser(id)),
      ),
    );

    expect(again).toEqual(times(first));
    const rows = await rowsFor(id);
    expect(rows.auth).toHaveLength(1);
    expect(rows.settings).toHaveLength(1);
  });

  it("parallel calls for an account with no settings row make one settings row", async () => {
    // The existing-account branch re-creates a missing settings row. Two
    // requests at once both saw it missing; the second insert then failed on
    // the settings key and failed its request.
    const id = "race-missing-settings";
    const userId = await helpers.ensureUserExists(kindeUser(id));
    await dbModule.db
      .delete(settingsSchema.userSettingsTable)
      .where(eq(settingsSchema.userSettingsTable.userId, userId));

    const results = await Promise.allSettled(
      Array.from({ length: PARALLEL }, () =>
        helpers.ensureUserExists(kindeUser(id)),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(times("fulfilled"));
    expect((await rowsFor(id)).settings).toHaveLength(1);
  });
});
