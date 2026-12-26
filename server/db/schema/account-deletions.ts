import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One row orders the deletion of one account (server/account-deletion.ts has
 * the steps). No name and no email address may go in here.
 */
export const accountDeletionsTable = pgTable("account_deletions", {
  /** No reference: the users row goes, and this one stays for 100 days. */
  userId: integer("user_id").primaryKey(),
  /** The login at Kinde. NULL some days after Kinde deleted it. */
  authUserId: text("auth_user_id").unique(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
  /** Our data is gone. NULL again after a restore of an older database. */
  accountDeletedAt: timestamp("account_deleted_at", { withTimezone: true }),
  /** A call to Kinde that got no clear answer: it may have worked. */
  kindeUnansweredSince: timestamp("kinde_unanswered_since", {
    withTimezone: true,
  }),
  kindeDeletedAt: timestamp("kinde_deleted_at", { withTimezone: true }),
});
