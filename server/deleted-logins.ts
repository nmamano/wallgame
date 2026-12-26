/**
 * The logins of deleted accounts, in memory, as one process serves all. The
 * table account_deletions is the truth; server/account-deletion.ts keeps the two
 * together. No import here: the game store and the sign-in both need this.
 *
 * A browser can have a good token of Kinde's for a day after the login is
 * deleted there. Without this set, a tab that is still open would make a new
 * account at once.
 */
const deletedLogins = new Set<string>();

export const isDeletedLogin = (authUserId: string): boolean =>
  deletedLogins.has(authUserId);

export const addDeletedLogin = (authUserId: string): void => {
  deletedLogins.add(authUserId);
};

export const forgetDeletedLogin = (authUserId: string): void => {
  deletedLogins.delete(authUserId);
};

export class DeletedLoginError extends Error {
  constructor() {
    super("This account was deleted.");
  }
}

/**
 * For code that writes a login into memory: a request can pass the sign-in
 * check, wait for the database, and come here after the account is gone.
 */
export const refuseDeletedLogin = (authUserId: string | undefined): void => {
  if (authUserId && isDeletedLogin(authUserId)) throw new DeletedLoginError();
};

/** What a past game shows. No player can choose a name with "deleted" in it. */
export const DELETED_PLAYER_NAME = "Deleted player";
