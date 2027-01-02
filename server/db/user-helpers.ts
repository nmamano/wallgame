import { db } from "./index";
import { usersTable, userAuthTable } from "./schema/users";
import { userSettingsTable } from "./schema/user-settings";
import { accountDeletionsTable } from "./schema/account-deletions";
import { DeletedLoginError } from "../deleted-logins";
import { eq, TransactionRollbackError } from "drizzle-orm";
import type { User } from "../../shared/contracts/user";
import type { Context } from "hono";

/**
 * User info returned from getUserFromKinde
 */
export interface UserInfo {
  userId: number;
  displayName: string;
  capitalizedDisplayName: string;
  hasChosenDisplayName: boolean;
  nameLocked: boolean;
  createdAt: Date;
  isDeleted: boolean;
}

/** The account that owns this sign-in identity, if one does yet. */
async function findUserIdForAuth(
  authUserId: string,
): Promise<number | undefined> {
  const rows = await db
    .select({ userId: userAuthTable.userId })
    .from(userAuthTable)
    .where(eq(userAuthTable.authUserId, authUserId))
    .limit(1);
  return rows[0]?.userId;
}

/**
 * A free random display name, "player_" and 10 lowercase letters (the user
 * can change it later), with its capitalized form.
 */
export async function pickDisplayName(): Promise<{
  displayName: string;
  capitalizedDisplayName: string;
}> {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (let attempt = 0; attempt < 10; attempt++) {
    let randomLetters = "";
    for (let i = 0; i < 10; i++) {
      randomLetters += letters[Math.floor(Math.random() * letters.length)];
    }
    const displayName = `player_${randomLetters}`;
    const taken = await db
      .select({ userId: usersTable.userId })
      .from(usersTable)
      .where(eq(usersTable.displayName, displayName))
      .limit(1);
    if (taken.length === 0) {
      return { displayName, capitalizedDisplayName: `Player_${randomLetters}` };
    }
  }
  throw new Error("Failed to generate a unique display name");
}

/**
 * Ensures a user exists in the database. If they don't exist, creates them
 * with default settings. Returns the user_id.
 *
 * Safe when several requests run it at the same time for one identity (board
 * task f48aa0ba): the first signed-in requests of the page do that at every
 * sign-up. The user row, its sign-in row and its settings row are written in
 * ONE transaction, and the sign-in row is inserted with ON
 * CONFLICT DO NOTHING on its unique auth_user_id. Postgres makes a second
 * insert of the same auth_user_id wait until the first transaction ends; if
 * the first committed, the second inserts nothing, rolls its whole
 * transaction back (so its users row is not kept), and reads the first one's
 * account. Before this, the steps were separate statements: the loser's users
 * row stayed with no sign-in identity (production, 2026-12-04) and counted as
 * a second sign-up.
 *
 * Throws DeletedLoginError for the login of a deleted account.
 */
export async function ensureUserExists(
  kindeUser: User,
  authProvider = "kinde",
): Promise<number> {
  if (!kindeUser) {
    throw new Error("Kinde user is null or undefined");
  }

  const authUserId = kindeUser.id;
  if (!authUserId) {
    throw new Error("Kinde user ID is missing");
  }

  const existingUserId = await findUserIdForAuth(authUserId);
  if (existingUserId !== undefined) {
    // An account from before settings rows existed has none: make it. One
    // statement, so two requests at once cannot both insert it.
    await db
      .insert(userSettingsTable)
      .values({ userId: existingUserId })
      .onConflictDoNothing();
    return existingUserId;
  }

  const { displayName, capitalizedDisplayName } = await pickDisplayName();

  let createdUserId: number | undefined;
  try {
    createdUserId = await db.transaction(async (tx) => {
      const [newUser] = await tx
        .insert(usersTable)
        .values({ displayName, capitalizedDisplayName, authProvider })
        .returning({ userId: usersTable.userId });

      const claimed = await tx
        .insert(userAuthTable)
        .values({ userId: newUser.userId, authProvider, authUserId })
        .onConflictDoNothing({ target: userAuthTable.authUserId })
        .returning({ userId: userAuthTable.userId });
      if (claimed.length === 0) {
        // Another request created this identity's account first.
        tx.rollback();
      }

      // A login of a deleted account gets no new one: a tab that is still open
      // would make it at once. After the insert above, and not before it: while
      // the old account stands, that insert waits for its deletion, whose order
      // is then committed and seen here.
      const deleted = await tx
        .select({ userId: accountDeletionsTable.userId })
        .from(accountDeletionsTable)
        .where(eq(accountDeletionsTable.authUserId, authUserId));
      if (deleted.length > 0) throw new DeletedLoginError();

      // All defaults are set in the schema, so the userId is enough.
      await tx.insert(userSettingsTable).values({ userId: newUser.userId });
      return newUser.userId;
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
  if (createdUserId !== undefined) return createdUserId;

  // The other request's transaction committed before ours could insert, so a
  // read now sees its account.
  const winnerUserId = await findUserIdForAuth(authUserId);
  if (winnerUserId === undefined) {
    throw new Error("Sign-in identity conflicted but has no account");
  }
  return winnerUserId;
}

/**
 * Gets user data from a Kinde user object.
 * Uses a JOIN query for efficiency (single database call).
 * If the user doesn't exist, creates them automatically.
 *
 * @param kindeUser - The Kinde user object from getUserMiddleware
 * @returns UserInfo object with userId, displayName, capitalizedDisplayName, createdAt, and isDeleted
 * @throws Error if kindeUser is invalid or user creation fails
 */
export async function getUserFromKinde(kindeUser: User): Promise<UserInfo> {
  if (!kindeUser) {
    throw new Error("Kinde user is null or undefined");
  }

  const authUserId = kindeUser.id;
  if (!authUserId) {
    throw new Error("Kinde user ID is missing");
  }

  // Get user_id and user info in a single query with JOIN
  const userData = await db
    .select({
      userId: userAuthTable.userId,
      displayName: usersTable.displayName,
      capitalizedDisplayName: usersTable.capitalizedDisplayName,
      hasChosenDisplayName: usersTable.hasChosenDisplayName,
      nameLocked: usersTable.nameLocked,
      createdAt: usersTable.createdAt,
      isDeleted: usersTable.isDeleted,
    })
    .from(userAuthTable)
    .innerJoin(usersTable, eq(userAuthTable.userId, usersTable.userId))
    .where(eq(userAuthTable.authUserId, authUserId))
    .limit(1);

  // If user doesn't exist, create them: this is their first request
  if (userData.length === 0) {
    const userId = await ensureUserExists(kindeUser);
    // After creating, fetch user info
    const newUserInfo = await db
      .select({
        displayName: usersTable.displayName,
        capitalizedDisplayName: usersTable.capitalizedDisplayName,
        hasChosenDisplayName: usersTable.hasChosenDisplayName,
        nameLocked: usersTable.nameLocked,
        createdAt: usersTable.createdAt,
        isDeleted: usersTable.isDeleted,
      })
      .from(usersTable)
      .where(eq(usersTable.userId, userId))
      .limit(1);

    if (newUserInfo.length === 0) {
      throw new Error("Failed to fetch user info after creation");
    }
    if (newUserInfo.length > 1) {
      throw new Error("Multiple users found after creation");
    }

    return {
      userId,
      displayName: newUserInfo[0].displayName,
      capitalizedDisplayName: newUserInfo[0].capitalizedDisplayName,
      hasChosenDisplayName: newUserInfo[0].hasChosenDisplayName,
      nameLocked: newUserInfo[0].nameLocked,
      createdAt: newUserInfo[0].createdAt,
      isDeleted: newUserInfo[0].isDeleted,
    };
  }

  return {
    userId: userData[0].userId,
    displayName: userData[0].displayName,
    capitalizedDisplayName: userData[0].capitalizedDisplayName,
    hasChosenDisplayName: userData[0].hasChosenDisplayName,
    nameLocked: userData[0].nameLocked,
    createdAt: userData[0].createdAt,
    isDeleted: userData[0].isDeleted,
  };
}

/**
 * Looks up the display name a logged-in account should be shown under.
 *
 * @param authUserId - The auth provider's user ID (e.g., Kinde ID or test header ID)
 * @returns The account's display name, or undefined if the account has no row yet
 */
export async function getDisplayNameForAuthUser(
  authUserId: string,
): Promise<string | undefined> {
  const rows = await db
    .select({
      displayName: usersTable.displayName,
      capitalizedDisplayName: usersTable.capitalizedDisplayName,
    })
    .from(userAuthTable)
    .innerJoin(usersTable, eq(userAuthTable.userId, usersTable.userId))
    .where(eq(userAuthTable.authUserId, authUserId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return undefined;
  }
  return row.capitalizedDisplayName ?? row.displayName;
}

/**
 * Gets userId from a Hono context (extracts Kinde user and converts to userId).
 * This is a convenience wrapper around getUserFromKinde for routes that only need the userId.
 *
 * @param c - Hono context object
 * @returns userId number
 * @throws Error if user ID not found or user data retrieval fails
 */
export async function getUserIdFromKinde(c: Context): Promise<number> {
  try {
    const kindeUser = c.get("user") as User | undefined;
    if (!kindeUser) {
      throw new Error("User not found in context");
    }
    const authUserId = kindeUser.id;

    if (!authUserId) {
      throw new Error("User ID not found");
    }

    const userInfo = await getUserFromKinde(kindeUser);
    return userInfo.userId;
  } catch (error) {
    if (error instanceof Error) {
      throw error;
    }
    throw new Error("Failed to get user data");
  }
}
