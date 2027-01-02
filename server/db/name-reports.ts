/**
 * The table of reported names. Only the database: scripts/name-decision.ts runs
 * beside the server and uses this too.
 */
import { and, desc, eq, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { REMOVED_NAME } from "../../shared/domain/player-name";
import { db } from "./index";
import { nameReportsTable as reports } from "./schema/name-reports";
import { usersTable } from "./schema/users";

/**
 * The one comparison of a name with a reported one. Never lower() of Postgres: it
 * makes another text of a few letters ("İ"), and such a name would stay for ever.
 */
export const isSameName = (reported: string, name: string): boolean =>
  name.toLowerCase() === reported;

export const saveReport = async (
  userId: number,
  reportedName: string,
): Promise<void> => {
  const name = reportedName.toLowerCase();
  // We gave this name to the seat ourselves.
  if (name === REMOVED_NAME.toLowerCase()) return;
  // The name is back after its replacement: the question is open again.
  await db
    .delete(reports)
    .where(
      and(
        eq(reports.userId, userId),
        eq(reports.name, name),
        eq(reports.decision, "replace"),
        isNotNull(reports.doneAt),
      ),
    );
  await db
    .insert(reports)
    .values({ userId, name })
    .onConflictDoUpdate({
      target: [reports.userId, reports.name],
      set: { reports: sql`${reports.reports} + 1` },
    });
};

/** Opens a row by hand, for the account's name of today. */
export const openReport = async (userId: number): Promise<boolean> => {
  const [account] = await db
    .select({ name: usersTable.displayName })
    .from(usersTable)
    .where(eq(usersTable.userId, userId));
  if (!account) return false;
  await saveReport(userId, account.name);
  return true;
};

/** False: there is no such report, or its name is being replaced already. */
export const decideReport = async (
  reportId: number,
  decision: "keep" | "replace",
): Promise<boolean> => {
  const decided = await db
    .update(reports)
    .set({ decision, decidedAt: new Date() })
    .where(
      and(
        eq(reports.reportId, reportId),
        or(isNull(reports.decision), ne(reports.decision, "replace")),
      ),
    )
    .returning({ reportId: reports.reportId });
  return decided.length > 0;
};

/** The player may choose a name again, but not the replaced one. */
export const unlockName = async (userId: number): Promise<boolean> => {
  const unlocked = await db
    .update(usersTable)
    .set({ nameLocked: false })
    .where(and(eq(usersTable.userId, userId), eq(usersTable.nameLocked, true)))
    .returning({ userId: usersTable.userId });
  return unlocked.length > 0;
};

/** The open ones first, then the last decisions. */
export const listReports = () =>
  db
    .select({
      report: reports.reportId,
      account: reports.userId,
      reportedName: reports.name,
      nameToday: usersTable.capitalizedDisplayName,
      isLocked: usersTable.nameLocked,
      reports: reports.reports,
      since: reports.firstReportedAt,
      decision: reports.decision,
      decidedAt: reports.decidedAt,
      doneAt: reports.doneAt,
    })
    .from(reports)
    .innerJoin(usersTable, eq(usersTable.userId, reports.userId))
    .orderBy(desc(isNull(reports.decision)), desc(reports.firstReportedAt));

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** The privacy page promises it: a name can hold what belongs to somebody else. */
export const forgetOldReports = async (now: number): Promise<void> => {
  await db
    .delete(reports)
    .where(
      and(
        lt(reports.decidedAt, new Date(now - KEEP_MS)),
        or(eq(reports.decision, "keep"), isNotNull(reports.doneAt)),
      ),
    );
};
