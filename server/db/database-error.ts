import { inspect } from "node:util";
import { DrizzleQueryError } from "drizzle-orm";
import postgres from "postgres";
import { formatFields } from "../log-line";

/**
 * A database error as this server may print it or send it out.
 *
 * Drizzle puts every value of the failed query into the error's message, and
 * Postgres names values in its own message and in `detail`. Those values hold
 * the browser id of a guest, which gives access to the guest's games, and the
 * sign-in ids of accounts. `console.error(label, error)` printed all of them
 * (task 859ec5e5, 2026-12-26).
 *
 * So the two error classes carry their own print form here, instead of a
 * wrapper at each of the hundred places that print an error: Hono's default
 * handler and the backstops in index.ts print errors too, and so will the next
 * place that somebody writes.
 *
 * What goes around the print form, so do not do it with a database error:
 *
 * - `error.message` and `error.stack`. For a text that leaves the server, use
 *   `errorTextForClient`.
 * - The error inside another Error: as its `cause`, in an AggregateError or as
 *   a property. Bun prints those raw (measured with 1.4.4).
 * - An error that ends the process before index.ts has its backstops: Bun
 *   prints it raw. A query at the start of the server must hold no value of a
 *   player, or catch its error.
 */

/** A SQL text holds placeholders ($1), never values; its start names the table. */
const STATEMENT_MAX_CHARS = 200;

type DatabaseError =
  | DrizzleQueryError
  | InstanceType<typeof postgres.PostgresError>
  | (Error & { code: string });

/**
 * A lost connection around a transaction is neither class: it is a plain Error
 * or an AggregateError from the driver or the socket, always with a string
 * `code` (CONNECTION_CLOSED, ECONNREFUSED). Our own errors have no `code`, so
 * a refused move never counts as one.
 */
export const isDatabaseError = (error: unknown): error is DatabaseError =>
  error instanceof DrizzleQueryError ||
  (error instanceof Error && "code" in error && typeof error.code === "string");

/**
 * What finds the fault, and no value: the error code, the table, the column,
 * the constraint and the start of the statement.
 */
export const describeDatabaseError = (error: DatabaseError): string => {
  const isQuery = error instanceof DrizzleQueryError;
  const source: unknown = isQuery ? error.cause : error;
  const postgresError =
    source instanceof postgres.PostgresError ? source : undefined;
  // A lost connection is a plain Error with a code, such as ECONNREFUSED.
  const code =
    source instanceof Error && "code" in source ? source.code : undefined;
  return `DatabaseError ${formatFields({
    kind: source instanceof Error ? source.name : undefined,
    code,
    table: postgresError?.table_name,
    column: postgresError?.column_name,
    constraint: postgresError?.constraint_name,
    statement: isQuery ? error.query.slice(0, STATEMENT_MAX_CHARS) : undefined,
  })}`;
};

/**
 * Make console.*, JSON.stringify and String() print the two classes as
 * `describeDatabaseError` does. server/db/index.ts calls it, so whoever has a
 * database connection has the print form.
 */
export const installDatabaseErrorPrintForm = (): void => {
  const printForm = {
    configurable: true,
    writable: true,
    value(this: DatabaseError): string {
      return describeDatabaseError(this);
    },
  };
  for (const errorClass of [DrizzleQueryError, postgres.PostgresError]) {
    for (const key of [inspect.custom, "toJSON", "toString"]) {
      Object.defineProperty(errorClass.prototype, key, printForm);
    }
  }
};

/** The text of an error for a client, or the fallback for a database error. */
export const errorTextForClient = <Fallback extends string | undefined>(
  error: unknown,
  fallback: Fallback,
): string | Fallback =>
  error instanceof Error && !isDatabaseError(error) ? error.message : fallback;
