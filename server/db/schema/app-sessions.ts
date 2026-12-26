import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/** The phone app's sign-ins (server/app-sessions.ts has the rules). */
export const appSessionsTable = pgTable(
  "app_sessions",
  {
    /** SHA-256 of the token, in hex. Only the phone has the token itself. */
    tokenHash: text("token_hash").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.userId, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("app_sessions_user_id_idx").on(table.userId)],
);
