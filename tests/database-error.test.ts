/**
 * What a database error may print and send (board task 859ec5e5).
 *
 * The browser id below stands for every value of a failed query. No printed
 * form and no text for a client may hold it.
 */
import { beforeAll, describe, expect, it } from "bun:test";
import { DrizzleQueryError } from "drizzle-orm";
import postgres from "postgres";
import {
  errorTextForClient,
  isDatabaseError,
  installDatabaseErrorPrintForm,
} from "../server/db/database-error";

const BROWSER_ID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

/** The driver builds its error from the fields that Postgres sends. */
const postgresError = (): Error => {
  const PostgresError = postgres.PostgresError as unknown as new (
    fields: Record<string, string>,
  ) => Error;
  return new PostgresError({
    message: `invalid input syntax for type uuid: "${BROWSER_ID}x"`,
    code: "23505",
    detail: `Key (anonymous_id)=(${BROWSER_ID}) already exists.`,
    table_name: "game_players",
    column_name: "anonymous_id",
    constraint_name: "game_players_pkey",
  });
};

const queryError = (cause: Error): Error =>
  new DrizzleQueryError(
    'insert into "game_players" ("anonymous_id") values ($1)',
    [BROWSER_ID],
    cause,
  );

beforeAll(installDatabaseErrorPrintForm);

describe("the printed form of a database error", () => {
  const printed: [string, () => string][] = [
    ["a query error", () => Bun.inspect(queryError(postgresError()))],
    [
      "a query error in the fields of a log call",
      () => Bun.inspect({ error: queryError(postgresError()), sessionId: "g" }),
    ],
    ["the driver's own error", () => Bun.inspect(postgresError())],
    ["JSON", () => JSON.stringify({ error: queryError(postgresError()) })],
    ["String()", () => String(queryError(postgresError()))],
    ["String() of the driver's own error", () => String(postgresError())],
  ];

  for (const [name, print] of printed) {
    it(`names the fault and no value: ${name}`, () => {
      const text = print();
      expect(text).not.toContain(BROWSER_ID);
      for (const part of [
        "code=23505",
        "table=game_players",
        "column=anonymous_id",
        "constraint=game_players_pkey",
      ]) {
        expect(text).toContain(part);
      }
    });
  }

  it("says which statement failed when Postgres names no table", () => {
    const lost = Object.assign(new Error("write CONNECTION_CLOSED"), {
      code: "CONNECTION_CLOSED",
    });
    const text = Bun.inspect(queryError(lost));
    expect(text).toContain("code=CONNECTION_CLOSED");
    expect(text).toContain("insert into");
    expect(text).toContain("game_players");
    expect(text).not.toContain(BROWSER_ID);
  });
});

/** What a transaction throws when the connection is lost around it. */
const lostConnections: [string, Error][] = [
  [
    "a plain Error with a code",
    Object.assign(new Error("write CONNECTION_CLOSED localhost:5432"), {
      code: "CONNECTION_CLOSED",
    }),
  ],
  [
    "an AggregateError with a code",
    Object.assign(new AggregateError([new Error("connect"), new Error("")]), {
      code: "ECONNREFUSED",
    }),
  ],
];

describe("isDatabaseError", () => {
  it("knows the two classes", () => {
    expect(isDatabaseError(queryError(postgresError()))).toBe(true);
    expect(isDatabaseError(postgresError())).toBe(true);
  });

  for (const [name, error] of lostConnections) {
    it(`knows a lost connection: ${name}`, () => {
      expect(isDatabaseError(error)).toBe(true);
    });
  }

  it("does not count our own errors, such as an illegal move", () => {
    expect(isDatabaseError(new Error("Illegal move"))).toBe(false);
    expect(isDatabaseError("Illegal move")).toBe(false);
  });
});

describe("errorTextForClient", () => {
  for (const [name, error] of lostConnections) {
    it(`gives the fallback for a lost connection: ${name}`, () => {
      expect(errorTextForClient(error, "Join failed")).toBe("Join failed");
    });
  }

  it("keeps the text of our own errors", () => {
    expect(errorTextForClient(new Error("Game is full"), "Join failed")).toBe(
      "Game is full",
    );
  });

  it("gives the fallback for a database error", () => {
    const error = queryError(postgresError());
    expect(errorTextForClient(error, "Join failed")).toBe("Join failed");
    expect(errorTextForClient(postgresError(), undefined)).toBeUndefined();
  });
});
