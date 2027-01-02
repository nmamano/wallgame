/**
 * What happens with a reported name (info/mobile-apps.md, section 4).
 *
 * The decision is only a word in the table: a person writes it with
 * scripts/name-decision.ts. The server does the rest here, every 10 minutes, as
 * only the server knows the games that run. Each step can run again without harm,
 * so a crash or a deploy has the same repair: the next sweep.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "./db";
import { forgetOldReports, isSameName, saveReport } from "./db/name-reports";
import { gamePlayersTable } from "./db/schema/game-players";
import { nameReportsTable } from "./db/schema/name-reports";
import { userAuthTable, usersTable } from "./db/schema/users";
import { pickDisplayName } from "./db/user-helpers";
import { findSession, renameSeats } from "./games/store";
import {
  broadcastLiveGamesUpsert,
  renameSpectators,
  sendMatchStatus,
} from "./routes/game-socket";
import { broadcastLobbyUpdate } from "./routes/games";
import type { ReportNameRequest } from "../shared/contracts/names";
import { REMOVED_NAME } from "../shared/domain/player-name";

// --- The report -------------------------------------------------------------

/**
 * The seat says whose name it is. Never look up a past game's name among the
 * accounts: another player can have it today.
 */
const findReported = async (
  where: ReportNameRequest,
): Promise<{ userId: number; name: string } | undefined> => {
  if ("player" in where) {
    const name = where.player.toLowerCase();
    const [account] = await db
      .select({ userId: usersTable.userId, name: usersTable.displayName })
      .from(usersTable)
      .where(eq(usersTable.displayName, name));
    return account;
  }
  const players = findSession(where.game)?.players;
  if (players) {
    const seat = [players.host, players.joiner].find(
      ({ playerId }) => playerId === where.seat,
    );
    if (!seat?.authUserId) return undefined;
    const [account] = await db
      .select({ userId: userAuthTable.userId })
      .from(userAuthTable)
      .where(eq(userAuthTable.authUserId, seat.authUserId));
    return account && { userId: account.userId, name: seat.displayName };
  }
  const [seat] = await db
    .select({
      userId: gamePlayersTable.userId,
      name: gamePlayersTable.displayName,
    })
    .from(gamePlayersTable)
    .where(
      and(
        eq(gamePlayersTable.gameId, where.game),
        eq(gamePlayersTable.playerOrder, where.seat),
      ),
    );
  return seat?.userId == null ? undefined : { ...seat, userId: seat.userId };
};

/** A guest and a bot have names of ours, so there is nothing to save. */
export const reportName = async (where: ReportNameRequest): Promise<void> => {
  const reported = await findReported(where);
  if (reported) await saveReport(reported.userId, reported.name);
};

// --- The replacement --------------------------------------------------------

/**
 * Takes the name away at every place that has it. True when there was nothing
 * left to do. In this order, as each connection of a player writes the name from
 * the account into the seat.
 */
const replaceName = async (userId: number, name: string): Promise<boolean> => {
  let isClean = true;

  // 1. The account.
  const fresh = await pickDisplayName();
  const today = await db.transaction(async (tx) => {
    const [account] = await tx
      .select({
        name: usersTable.displayName,
        capitalized: usersTable.capitalizedDisplayName,
      })
      .from(usersTable)
      .where(eq(usersTable.userId, userId))
      .for("update");
    if (!account) return undefined;
    if (!isSameName(name, account.name)) return account.capitalized;
    isClean = false;
    // hasChosenDisplayName stays: else "Choose your name", which cannot be
    // closed, would ask for a name that the server then refuses.
    await tx
      .update(usersTable)
      .set({ ...fresh, nameLocked: true })
      .where(eq(usersTable.userId, userId));
    return fresh.capitalizedDisplayName;
  });
  // The account was deleted, and the report with it.
  if (today === undefined) return true;

  // 2. The games in memory.
  const logins = await db
    .select({ login: userAuthTable.authUserId })
    .from(userAuthTable)
    .where(eq(userAuthTable.userId, userId));
  for (const { login } of logins) {
    const isReported = (text: string) => isSameName(name, text);
    for (const session of renameSeats(login, isReported, today)) {
      isClean = false;
      sendMatchStatus(session.id);
      broadcastLiveGamesUpsert(session.id);
      if (session.matchType === "matchmaking" && session.status === "waiting")
        broadcastLobbyUpdate();
    }
    if (renameSpectators(login, isReported, today)) isClean = false;
  }

  // 3. The past games. The lock first, in a statement of its own: a game that is
  // being saved holds this row, and the next statement must see its seats.
  await db.transaction(async (tx) => {
    await tx
      .select({ userId: usersTable.userId })
      .from(usersTable)
      .where(eq(usersTable.userId, userId))
      .for("update");
    const names = await tx
      .selectDistinct({ name: gamePlayersTable.displayName })
      .from(gamePlayersTable)
      .where(eq(gamePlayersTable.userId, userId));
    const reported = names
      .map((row) => row.name)
      .filter((text) => isSameName(name, text));
    if (reported.length === 0) return;
    isClean = false;
    await tx
      .update(gamePlayersTable)
      .set({ displayName: REMOVED_NAME })
      .where(
        and(
          eq(gamePlayersTable.userId, userId),
          inArray(gamePlayersTable.displayName, reported),
        ),
      );
  });
  return isClean;
};

/**
 * A row is done only when a later sweep finds nothing: a player can sit down with
 * a name that was read just before step 1.
 */
export const sweepNameReports = async (now = Date.now()): Promise<void> => {
  const orders = await db
    .select()
    .from(nameReportsTable)
    .where(
      and(
        eq(nameReportsTable.decision, "replace"),
        isNull(nameReportsTable.doneAt),
      ),
    );
  for (const { reportId, userId, name } of orders) {
    try {
      if (!(await replaceName(userId, name))) continue;
      await db
        .update(nameReportsTable)
        .set({ doneAt: new Date(now) })
        .where(eq(nameReportsTable.reportId, reportId));
    } catch (error) {
      // One that fails must not stop the others. No name in the log.
      console.error(`[name-reports] report ${reportId} not replaced`, error);
    }
  }
  await forgetOldReports(now);
};
