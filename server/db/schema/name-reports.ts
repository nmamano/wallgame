import { sql } from "drizzle-orm";
import {
  check,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * The reported names of players, one row for each account and name. A decision
 * "replace" orders what server/name-reports.ts does. Who reported is not stored,
 * and the privacy page says so.
 */
export const nameReportsTable = pgTable(
  "name_reports",
  {
    reportId: integer("report_id").primaryKey().generatedAlwaysAsIdentity(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.userId, { onDelete: "cascade" }),
    /** In lowercase letters, made by JavaScript: see isSameName. */
    name: varchar("name", { length: 255 }).notNull(),
    reports: integer("reports").notNull().default(1),
    firstReportedAt: timestamp("first_reported_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decision: text("decision").$type<"keep" | "replace">(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Only for "replace": the old name is nowhere any more. */
    doneAt: timestamp("done_at", { withTimezone: true }),
  },
  (table) => [
    unique("name_reports_user_id_name_unique").on(table.userId, table.name),
    check(
      "name_reports_decision",
      sql`${table.decision} IN ('keep', 'replace')`,
    ),
  ],
);
