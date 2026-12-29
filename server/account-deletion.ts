/**
 * Deletes an account: our data, and the login at Kinde (info/mobile-apps.md,
 * section 4).
 *
 * One row in account_deletions orders it. Every step after the row can run again
 * without harm, so a crash, a deploy or a fault at Kinde all have the same
 * repair: `sweepDeletions` runs the steps again until the row is finished.
 */
import { and, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { db } from "./db";
import { accountDeletionsTable as deletions } from "./db/schema/account-deletions";
import { gamePlayersTable } from "./db/schema/game-players";
import { usersTable } from "./db/schema/users";
import { ensureUserExists } from "./db/user-helpers";
import {
  addDeletedLogin,
  DELETED_PLAYER_NAME,
  DeletedLoginError,
  forgetDeletedLogin,
} from "./deleted-logins";
import {
  cancelGameSession,
  clearDeletedSeat,
  type DeletedSeat,
  markDeletedSeats,
  resignGame,
} from "./games/store";
import { deleteAtKinde, getDeletionToken } from "./kinde-deletion";
import {
  closeSpectatorsOfLogin,
  endGameEngineSessions,
  finishGame,
  sendMatchStatus,
} from "./routes/game-socket";
import { broadcastLobbyUpdate } from "./routes/games";
import type { AccountDeletionStatus } from "../shared/contracts/account";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer than any token of Kinde's lives in a browser (a day, by default). */
const KEEP_LOGIN_MS = 7 * DAY_MS;
/** Longer than any backup from before the deletion: see the restore runbook. */
const KEEP_ROW_MS = 100 * DAY_MS;
const SWEEP_EVERY_MS = 10 * 60 * 1000;

type Row = typeof deletions.$inferSelect;

const readRow = async (
  key: { userId: number } | { authUserId: string },
): Promise<Row | undefined> => {
  const [row] = await db
    .select()
    .from(deletions)
    .where(
      "userId" in key
        ? eq(deletions.userId, key.userId)
        : eq(deletions.authUserId, key.authUserId),
    );
  return row;
};

const statusOf = (row: Row | undefined): AccountDeletionStatus =>
  row && (!row.accountDeletedAt || !row.kindeDeletedAt)
    ? "finishing"
    : "deleted";

// --- Step 2: the games ------------------------------------------------------

const endGame = async ({ session, player }: DeletedSeat): Promise<void> => {
  if (session.cancelled) return;
  if (session.status === "waiting") {
    // Only the host sits in a game that waits.
    cancelGameSession({ id: session.id, token: session.players.host.token });
    endGameEngineSessions(session.id);
    if (session.matchType === "matchmaking") broadcastLobbyUpdate();
    sendMatchStatus(session.id);
    return;
  }
  resignGame({
    id: session.id,
    playerId: player.playerId,
    timestamp: Date.now(),
    cause: "player",
  });
  // Also for a game that was over before: its rating may have failed, and
  // without the account the opponent could never get it.
  if (!(await finishGame(session.id, "account deletion")))
    throw new Error(`The end of game ${session.id} is not saved yet`);
};

/** Throws when the end of a game is not saved: then the account must stay. */
const endGamesOf = async (authUserId: string): Promise<void> => {
  closeSpectatorsOfLogin(authUserId);
  const seats = markDeletedSeats(authUserId);
  const ended = await Promise.allSettled(seats.map(endGame));
  const failed = ended.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  seats.forEach(clearDeletedSeat);
  // The end of the game went out with the old name in it. Without this, the
  // opponent's open page would keep the name.
  for (const { session } of seats) sendMatchStatus(session.id);
};

// --- Step 3: our data -------------------------------------------------------

const deleteAccountData = (userId: number): Promise<void> =>
  db.transaction(async (tx) => {
    // The lock first, in a statement of its own: a game that is being saved
    // holds this row, and the statements below must see its seats.
    const [account] = await tx
      .select({ userId: usersTable.userId })
      .from(usersTable)
      .where(eq(usersTable.userId, userId))
      .for("update");
    if (account) {
      const browsers = await tx
        .selectDistinct({ id: gamePlayersTable.anonymousId })
        .from(gamePlayersTable)
        .where(
          and(
            eq(gamePlayersTable.userId, userId),
            isNotNull(gamePlayersTable.anonymousId),
          ),
        );
      await tx
        .update(gamePlayersTable)
        .set({
          userId: null,
          anonymousId: null,
          displayName: DELETED_PLAYER_NAME,
        })
        .where(eq(gamePlayersTable.userId, userId));
      // What the same browsers played signed out. Never a seat that belongs to
      // another account.
      const ids = browsers.flatMap(({ id }) => (id ? [id] : []));
      if (ids.length > 0) {
        await tx
          .update(gamePlayersTable)
          .set({ anonymousId: null })
          .where(
            and(
              isNull(gamePlayersTable.userId),
              inArray(gamePlayersTable.anonymousId, ids),
            ),
          );
      }
      // Everything else that refers to the account goes with it (ON DELETE
      // CASCADE); tests/integration/account-deletion.test.ts checks that.
      await tx.delete(usersTable).where(eq(usersTable.userId, userId));
    }
    await tx
      .update(deletions)
      .set({ accountDeletedAt: new Date() })
      .where(eq(deletions.userId, userId));
  });

// --- Step 4: the login at Kinde ---------------------------------------------

const deleteLoginAtKinde = async (row: Row, login: string): Promise<void> => {
  const write = (set: Partial<Row>) =>
    db.update(deletions).set(set).where(eq(deletions.userId, row.userId));

  // Before the mark: without a token nothing can have been deleted.
  const token = await getDeletionToken();
  const hadNoAnswerBefore = row.kindeUnansweredSince !== null;
  if (!hadNoAnswerBefore) await write({ kindeUnansweredSince: new Date() });

  const answer = await deleteAtKinde(token, login);
  if (answer === "unanswered") return;
  if (
    answer === "deleted" ||
    (answer === "unknown-user" && hadNoAnswerBefore)
  ) {
    await write({ kindeDeletedAt: new Date(), kindeUnansweredSince: null });
    return;
  }
  // A clear no. It says nothing about an older call that got no answer.
  if (!hadNoAnswerBefore) await write({ kindeUnansweredSince: null });
  console.error("[account-deletion] login not deleted at Kinde", {
    userId: row.userId,
    answer,
  });
};

// --- The steps, and what runs them ------------------------------------------

const runSteps = async (userId: number): Promise<AccountDeletionStatus> => {
  const row = await readRow({ userId });
  if (!row) throw new Error("There is no order for this deletion");
  if (!row.accountDeletedAt) {
    if (row.authUserId) await endGamesOf(row.authUserId);
    await deleteAccountData(userId);
    // The number is for the restore runbook. No name.
    console.info(`[account-deletion] account deleted userId=${userId}`);
  }
  if (!row.kindeDeletedAt && row.authUserId) {
    await deleteLoginAtKinde(row, row.authUserId);
  }
  return statusOf(await readRow({ userId }));
};

const running = new Map<number, Promise<AccountDeletionStatus>>();

/**
 * One run for one account at a time: two calls to Kinde at once would take away
 * each other's mark. Never throws: the row is there, so the sweep goes on.
 */
const run = (userId: number): Promise<AccountDeletionStatus> => {
  const current = running.get(userId);
  if (current) return current;
  const next = runSteps(userId)
    .catch((error: unknown): AccountDeletionStatus => {
      console.error("[account-deletion] stopped, to be continued", {
        userId,
        error,
      });
      return "finishing";
    })
    .finally(() => running.delete(userId));
  running.set(userId, next);
  return next;
};

/**
 * Nothing was deleted, and nothing will be. It never carries the database error
 * as its cause: Bun prints a cause raw, with the player's login in it.
 */
export class NothingDeletedError extends Error {}

/** Returns only when the table has the order for exactly this login. */
const writeOrder = async (
  userId: number,
  authUserId: string,
): Promise<void> => {
  try {
    const written = await db
      .insert(deletions)
      .values({ userId, authUserId, requestedAt: new Date() })
      .onConflictDoNothing()
      .returning({ userId: deletions.userId });
    if (written.length > 0) return;
  } catch (error) {
    console.error("[account-deletion] not written", { userId, error });
  }
  // The row may be there: from an earlier request, or from this one, as a lost
  // connection does not say if it was written. It may also be an older row with
  // the same number, which says nothing about this account. When this read fails
  // too, its error goes to the caller: we cannot tell.
  const row = await readRow({ userId });
  if (row?.authUserId !== authUserId) {
    throw new NothingDeletedError("not written");
  }
};

/**
 * Orders the deletion and runs it. Throws NothingDeletedError when the order was
 * not written, and any other error when we cannot tell.
 */
export const deleteAccount = async (
  authUserId: string,
): Promise<AccountDeletionStatus> => {
  let userId: number;
  try {
    // The login may have no account yet. With one, a sign-up that is still
    // open has ended, so the row always comes before the end of the account.
    userId = await ensureUserExists({ id: authUserId });
  } catch (error) {
    if (error instanceof DeletedLoginError) {
      return statusOf(await readRow({ authUserId }));
    }
    console.error("[account-deletion] no account", error);
    throw new NothingDeletedError("no account");
  }
  await writeOrder(userId, authUserId);
  addDeletedLogin(authUserId);
  return run(userId);
};

/** For a deleted login that signs in again: Kinde may still have it. */
export const continueDeletion = async (authUserId: string): Promise<void> => {
  const row = await readRow({ authUserId });
  if (row) await run(row.userId);
};

/** Only adds: a deletion can be ordered while this reads. */
export const loadDeletedLogins = async (): Promise<void> => {
  const rows = await db
    .select({ login: deletions.authUserId })
    .from(deletions)
    .where(isNotNull(deletions.authUserId));
  for (const { login } of rows) if (login) addDeletedLogin(login);
};

const forgetOldDeletions = async (now: number): Promise<void> => {
  const finished = and(
    isNotNull(deletions.accountDeletedAt),
    lt(deletions.kindeDeletedAt, new Date(now - KEEP_LOGIN_MS)),
  );
  const old = await db
    .select({ userId: deletions.userId, login: deletions.authUserId })
    .from(deletions)
    .where(and(finished, isNotNull(deletions.authUserId)));
  for (const { userId, login } of old) {
    await db
      .update(deletions)
      .set({ authUserId: null })
      .where(eq(deletions.userId, userId));
    if (login) forgetDeletedLogin(login);
  }
  await db
    .delete(deletions)
    .where(
      and(finished, lt(deletions.requestedAt, new Date(now - KEEP_ROW_MS))),
    );
};

export const sweepDeletions = async (now = Date.now()): Promise<void> => {
  await loadDeletedLogins();
  const open = await db
    .select({ userId: deletions.userId })
    .from(deletions)
    .where(
      or(isNull(deletions.accountDeletedAt), isNull(deletions.kindeDeletedAt)),
    );
  for (const { userId } of open) await run(userId);
  await forgetOldDeletions(now);
};

/** Started once by the process entrypoint, after `loadDeletedLogins`. */
export const startDeletionSweep = (): void => {
  let sweeping = false;
  const sweep = () => {
    if (sweeping) return;
    sweeping = true;
    sweepDeletions()
      .catch((error: unknown) =>
        console.error("[account-deletion] sweep failed", error),
      )
      .finally(() => {
        sweeping = false;
      });
  };
  sweep();
  setInterval(sweep, SWEEP_EVERY_MS).unref();
};
